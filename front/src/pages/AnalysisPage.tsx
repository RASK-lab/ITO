import { useCallback, useEffect, useRef, useState } from "react";
import { Turnstile, type TurnstileInstance } from "@marsidev/react-turnstile";
import { saveDrawing } from "../api/drawings";
import type { SavedDrawing } from "../api/drawings";
import { BRUSHES, loadBrush, saveBrush } from "../brushes";
import type { Brush } from "../brushes";
import { WritingCanvas } from "../components/WritingCanvas";
import type { WritingCanvasHandle } from "../components/WritingCanvas";
import { ResultPage } from "./ResultPage";
import "./AnalysisPage.css";

/**
 * 分析ツール（アドレスは #analysis。本番でも、合言葉を入れれば使える）。
 *
 * 本番と同じ書く枠（WritingCanvas。ブラシも書く画面と同じ）と同じ確定（saveDrawing → POST /api/drawings）を使い、
 * 届いた結果に加えて、バックエンドが残した判定の中身（GET /api/analysis/judgments/<id>）を出す:
 * 綺麗さ、印象の確率（ResNet18）、とても強い印象の閾値、特別な書き方、時間。
 * 合言葉はヘッダー X-Analysis-Passcode で送る（back/src/judge/router.py。手元で DEV=1 なら要らない）。
 * ここで確定した「と」も、本番の記録（書いた人の名前は「分析ツール」）と、レアの閾値の自動更新に入る。
 */

type Impression = {
  id: string;
  source: "model" | "algorithm";
  probs: Record<string, number> | null;
  strong: boolean;
  threshold: number | null;
  threshold_source?: "prior" | "adaptive";
  threshold_n?: number;
  threshold_prior?: number;
  threshold_raw?: number;
  model: string | null;
};

type Judgment = {
  sock_id: string;
  comment: string;
  degraded: boolean;
  special: string | null;
  special_checks: Record<string, boolean>;
  quality: { rank: number; score: number; geometry: number };
  impression: Impression;
  is_to: { final: boolean; geometry_total: number; distractors: Record<string, number> };
  features: Record<string, number | null>;
  geometry_items: Record<string, number>;
  ignored_strokes: number[];
  timings_ms: Record<string, number>;
  ai_timeout?: boolean;
  ai_error?: boolean;
  comment_retried?: boolean;
  comment_retry_reasons?: string[];
  impression_required?: boolean;
  [key: string]: unknown;
};

type Status = {
  impression: {
    loaded: boolean;
    path: string;
    name?: string;
    priors?: Record<string, number>;
    thresholds?: Record<string, { threshold: number; threshold_source: string; threshold_n: number }> | null;
  };
  strong: { auto: boolean; quantile: number; min_count: number; window: number; max_shift: number };
  llm: { enabled: boolean; model: string; today: number; daily_limit: number; budget_s: number };
};

type Attempt = {
  saved: SavedDrawing;
  drawingImage: string;
  judgment: Judgment | null;
  error: string;
  elapsedMs: number;
};

const LABELS: Record<string, string> = {
  kawaii: "可愛い", kakkoii: "かっこいい", teinei: "丁寧", koseiteki: "個性的",
};

const SPECIAL_LABELS: Record<string, string> = {
  not_to: "「と」と読めない", one_stroke: "一筆書き", reversed_order: "書き順が逆", many_taps: "誤タップが多い",
  masterpiece: "綺麗さ 95 以上", very_fast: "0.5 秒未満", very_slow: "60 秒以上", very_small: "とても小さい",
  very_large: "とても大きい", strong_impression: "とても強い印象", balanced: "どの軸にも偏らない",
};

class Unauthorized extends Error {}

const PASSCODE_KEY = "ito.analysis.passcode";

function loadPasscode() {
  try {
    return localStorage.getItem(PASSCODE_KEY) ?? "";
  } catch {
    return "";
  }
}

function savePasscode(passcode: string) {
  try {
    localStorage.setItem(PASSCODE_KEY, passcode);
  } catch {
    // 覚えられなくても、このページを開いている間は使える
  }
}

async function getJson<T>(path: string, passcode: string): Promise<T> {
  const response = await fetch(path, { headers: { "X-Analysis-Passcode": passcode } });
  if (response.status === 401) throw new Unauthorized("合言葉が違います");
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.json() as Promise<T>;
}

function fmt(value: number | null | undefined, digits = 2) {
  return value === null || value === undefined ? "-" : value.toFixed(digits);
}

export function AnalysisPage() {
  const canvasRef = useRef<WritingCanvasHandle>(null);
  const turnstileRef = useRef<TurnstileInstance>(null);
  /** Turnstile のトークン（書く画面と同じ。1 回きりで、無いあいだは確定を押せない） */
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [strokeCount, setStrokeCount] = useState(0);
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [statusError, setStatusError] = useState("");
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [selected, setSelected] = useState(0);
  const [showResultPage, setShowResultPage] = useState(false);
  const [error, setError] = useState("");
  const [brush, setBrush] = useState<Brush>(loadBrush);
  const [passcode, setPasscode] = useState(loadPasscode);
  /** 合言葉が要る（まだ入れていない・違う）とき true */
  const [locked, setLocked] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState("");

  const loadStatus = useCallback(async () => {
    try {
      setStatus(await getJson<Status>("/api/analysis/status", passcode));
      setStatusError("");
      setLocked(false);
    } catch (e) {
      if (e instanceof Unauthorized) {
        setLocked(true);
        return;
      }
      setStatusError(String(e));
    }
  }, [passcode]);

  useEffect(() => {
    // 最初に 1 回だけ状態を読む（読み終わったら画面を更新する）
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadStatus();
  }, [loadStatus]);

  async function handleConfirm() {
    const drawing = canvasRef.current?.exportDrawing();
    const token = turnstileToken;
    if (!drawing || !token) return;
    setTurnstileToken(null);
    turnstileRef.current?.reset();
    setSending(true);
    setError("");
    const started = performance.now();
    try {
      // 本番の画面と同じ確定（15 秒で打ち切る）
      const saved = await saveDrawing(drawing, "分析ツール", token);
      const elapsedMs = Math.round(performance.now() - started);
      let judgment: Judgment | null = null;
      let judgmentError = "";
      try {
        judgment = await getJson<Judgment>(`/api/analysis/judgments/${saved.id}`, passcode);
      } catch (e) {
        judgmentError = String(e);
      }
      setAttempts((list) => [{ saved, drawingImage: drawing.image, judgment, error: judgmentError, elapsedMs }, ...list]);
      setSelected(0);
      void loadStatus();
    } catch (e) {
      setError(`確定に失敗しました: ${String(e)}`);
    }
    setSending(false);
  }

  const current = attempts[selected];

  if (locked) {
    return (
      <div className="dev analysis">
        <main>
          <h1>分析ページ</h1>
          <form
            className="analysis-lock"
            onSubmit={(e) => {
              e.preventDefault();
              const value = passcodeInput.trim();
              savePasscode(value);
              setPasscode(value);
            }}
          >
            <label htmlFor="analysis-passcode">合言葉</label>
            <input
              id="analysis-passcode"
              value={passcodeInput}
              autoComplete="off"
              onChange={(e) => setPasscodeInput(e.target.value)}
            />
            <button type="submit" disabled={passcodeInput.trim() === ""}>開く</button>
            {passcode && <p className="dev-error">合言葉が違います。</p>}
          </form>
        </main>
      </div>
    );
  }

  if (showResultPage && current) {
    // 本番の結果の画面（シェアも本番と同じ）
    return (
      <ResultPage
        result={current.saved}
        drawingImage={current.drawingImage}
        onAgain={() => setShowResultPage(false)}
        autoOpen
      />
    );
  }

  return (
    <div className="dev analysis">
      <main>
        <h1>分析ページ</h1>
        <label className="analysis-brush">
          ブラシ
          <select
            id="analysis-brush"
            value={brush.id}
            disabled={sending}
            onChange={(e) => {
              const next = BRUSHES.find((b) => b.id === e.target.value) ?? brush;
              setBrush(next);
              saveBrush(next);
            }}
          >
            {BRUSHES.map((b) => (
              <option key={b.id} value={b.id}>{b.name}（{b.note}）</option>
            ))}
          </select>
        </label>
        <WritingCanvas ref={canvasRef} disabled={sending} brush={brush} onChange={(count) => setStrokeCount(count)} />
        <Turnstile
          ref={turnstileRef}
          siteKey={import.meta.env.VITE_TURNSTILE_SITE_KEY}
          options={{ appearance: "interaction-only" }}
          onSuccess={setTurnstileToken}
          onExpire={() => setTurnstileToken(null)}
          onError={() => setTurnstileToken(null)}
        />
        <div className="actions">
          <button type="button" onClick={() => canvasRef.current?.clear()} disabled={strokeCount === 0 || sending}>
            消去
          </button>
          <button type="button" onClick={() => canvasRef.current?.undo()} disabled={strokeCount === 0 || sending}>
            1つ戻る
          </button>
          <button type="button" onClick={handleConfirm} disabled={strokeCount === 0 || sending || !turnstileToken}>
            {sending ? "判定中…" : "確定"}
          </button>
        </div>
        <p className="message" role="status">{error}</p>
        <StatusPanel status={status} error={statusError} onReload={loadStatus} />
      </main>

      <section className="dev-panel">
        {current ? (
          <AttemptView
            attempt={current}
            onOpenResultPage={() => setShowResultPage(true)}
          />
        ) : (
          <p>左の枠に「と」を書いて「確定」を押すと、本番と同じ判定（POST /api/drawings）の結果と中身が出ます。</p>
        )}
        {attempts.length > 0 && (
          <>
            <h2>これまでの確定（新しい順）</h2>
            <table className="dev-table">
              <thead>
                <tr><th>#</th><th>くつした</th><th>印象</th><th>綺麗さ</th><th>特別</th><th>AI</th><th>時間</th></tr>
              </thead>
              <tbody>
                {attempts.map((a, i) => (
                  <tr key={a.saved.id} className={i === selected ? "selected" : ""} onClick={() => setSelected(i)}>
                    <td>{attempts.length - i}</td>
                    <td>{a.saved.sock.id}（{a.saved.sock.rarity}）</td>
                    <td>{a.judgment ? LABELS[a.judgment.impression.id] ?? a.judgment.impression.id : "-"}</td>
                    <td>{a.judgment?.quality.rank ?? "-"}</td>
                    <td>{a.judgment?.special ? SPECIAL_LABELS[a.judgment.special] ?? a.judgment.special : ""}</td>
                    <td>{a.judgment ? (a.judgment.degraded ? "テンプレート" : "Claude") : "-"}</td>
                    <td>{(a.elapsedMs / 1000).toFixed(1)} 秒</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>
    </div>
  );
}

function StatusPanel({ status, error, onReload }: { status: Status | null; error: string; onReload: () => void }) {
  if (error) return <p className="dev-error">{error}</p>;
  if (!status) return <p>状態を読み込み中…</p>;
  const imp = status.impression;
  return (
    <details className="dev-status" open>
      <summary>
        分析の状態 <button type="button" onClick={onReload}>更新</button>
      </summary>
      <ul>
        <li>
          印象のモデル: {imp.loaded ? <b>{imp.name}</b> : <span className="dev-error">読み込めていない（アルゴリズムの印象で動く）: {imp.path}</span>}
        </li>
        <li>
          メッセージの AI: {status.llm.enabled ? <b>Claude（{status.llm.model}）</b> : <span className="dev-error">キーなし（テンプレートの文）</span>}
          ／ 今日 {status.llm.today} 回（上限 {status.llm.daily_limit}）／ 待つのは {status.llm.budget_s} 秒まで
        </li>
        <li>
          とても強い印象の境目: {status.strong.auto ? "判定のたびに自動で更新" : "自動の更新は止めている"}
          （上位 {Math.round((1 - status.strong.quantile) * 1000) / 10}%、{status.strong.min_count} 件までは .json の値）
        </li>
      </ul>
      {imp.priors && (
        <table className="dev-table">
          <thead><tr><th>印象</th><th>.json の値</th><th>いまの境目</th><th>出どころ</th><th>件数</th></tr></thead>
          <tbody>
            {Object.entries(imp.priors).map(([k, prior]) => {
              const t = imp.thresholds?.[k];
              return (
                <tr key={k}>
                  <td>{LABELS[k] ?? k}</td>
                  <td>{fmt(prior, 3)}</td>
                  <td>{fmt(t?.threshold ?? prior, 3)}</td>
                  <td>{t ? (t.threshold_source === "adaptive" ? "本番の確率から" : ".json の値") : "-"}</td>
                  <td>{t?.threshold_n ?? "-"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </details>
  );
}

function AttemptView({ attempt, onOpenResultPage }: { attempt: Attempt; onOpenResultPage: () => void }) {
  const { saved, judgment: j } = attempt;
  return (
    <div className="dev-attempt">
      <div className="dev-result">
        <img src={saved.sock.image} alt={saved.sock.name} width={160} height={160} />
        <div>
          <p><b>{saved.sock.name}</b>（{saved.sock.id}・{saved.sock.rarity}）</p>
          <p>{saved.message}</p>
          <p className="dev-muted">
            確定から結果まで {(attempt.elapsedMs / 1000).toFixed(1)} 秒 ／ id {saved.id}
          </p>
          <button type="button" onClick={onOpenResultPage}>本番の結果の画面で見る</button>
        </div>
      </div>
      {attempt.error && <p className="dev-error">判定の中身を読めませんでした: {attempt.error}</p>}
      {j && <JudgmentView j={j} />}
    </div>
  );
}

function JudgmentView({ j }: { j: Judgment }) {
  const imp = j.impression;
  const top = imp.probs ? Math.max(...Object.values(imp.probs)) : null;
  return (
    <>
      <h2>判定の中身</h2>
      <table className="dev-table">
        <tbody>
          <tr>
            <th>綺麗さ</th>
            <td>
              <b>{j.quality.rank}</b> / 5（品質点 {fmt(j.quality.score, 1)}、お手本との一致 {j.quality.geometry}）
            </td>
          </tr>
          <tr>
            <th>「と」か</th>
            <td>
              {j.is_to.final ? "「と」に見える" : "「と」に見えない"}（一致 {j.is_to.geometry_total}、
              {Object.entries(j.is_to.distractors).map(([c, v]) => `${c} ${v}`).join("・")}）
            </td>
          </tr>
          <tr>
            <th>印象</th>
            <td>
              <b>{LABELS[imp.id] ?? imp.id}</b>（{imp.source === "model" ? `モデル ${imp.model}` : "アルゴリズム（モデルが使えない）"}）
              {imp.probs && (
                <div className="dev-bars">
                  {Object.entries(imp.probs).map(([k, v]) => (
                    <div key={k} className="dev-bar">
                      <span>{LABELS[k] ?? k}</span>
                      <span className="dev-bar-track">
                        <span className={k === imp.id ? "dev-bar-fill top" : "dev-bar-fill"} style={{ width: `${v * 100}%` }} />
                        {k === imp.id && imp.threshold !== null && (
                          <span className="dev-bar-threshold" style={{ left: `${imp.threshold * 100}%` }} title="境目" />
                        )}
                      </span>
                      <span>{fmt(v, 3)}</span>
                    </div>
                  ))}
                </div>
              )}
            </td>
          </tr>
          <tr>
            <th>印象の強さ</th>
            <td>
              {imp.strong ? <b>印象の強さ</b> : "ふつう"}（確率 {fmt(top, 3)} ／ 閾値 {fmt(imp.threshold, 3)}）
            </td>
          </tr>
          <tr>
            <th>特殊条件</th>
            <td>
              {j.special ? <b>{SPECIAL_LABELS[j.special] ?? j.special}</b> : "なし（綺麗さ × 印象 のマス）"}
              <div className="dev-checks">
                {Object.entries(j.special_checks).map(([k, v]) => (
                  <span key={k} className={v ? "on" : ""}>{SPECIAL_LABELS[k] ?? k}</span>
                ))}
              </div>
            </td>
          </tr>
          <tr>
            <th>時間（ミリ秒）</th>
            <td>{Object.entries(j.timings_ms).map(([k, v]) => `${k} ${v}`).join("、")}</td>
          </tr>
        </tbody>
      </table>
      <details>
        <summary>特徴量とお手本との照合</summary>
        <table className="dev-table">
          <tbody>
            {Object.entries({ ...j.geometry_items, ...j.features }).map(([k, v]) => (
              <tr key={k}><th>{k}</th><td>{typeof v === "number" ? fmt(v, 3) : String(v)}</td></tr>
            ))}
          </tbody>
        </table>
      </details>
      <details>
        <summary>判定の中身をそのまま（JSON）</summary>
        <pre>{JSON.stringify(j, null, 2)}</pre>
      </details>
    </>
  );
}
