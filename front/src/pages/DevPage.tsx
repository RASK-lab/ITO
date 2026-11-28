import { useCallback, useEffect, useRef, useState } from "react";
import { saveDrawing } from "../api/drawings";
import type { SavedDrawing } from "../api/drawings";
import { loadBrush, saveBrush } from "../brushes";
import type { Brush } from "../brushes";
import { BrushPicker } from "../components/BrushPicker";
import { WritingCanvas } from "../components/WritingCanvas";
import type { WritingCanvasHandle } from "../components/WritingCanvas";
import { ResultPage } from "./ResultPage";

/**
 * 開発者用の確認ページ（アドレスは #dev。npm run dev のときだけ。本番のビルドには入らない）。
 *
 * 本番と同じ書く枠（WritingCanvas）と同じ確定（saveDrawing → POST /api/drawings）を使い、
 * 届いた結果に加えて、バックエンドが残した判定の中身（GET /api/dev/judgments/<id>）を出す:
 * 綺麗さ、印象の確率（ResNet18）、とても強い印象の境目、特別な書き方、AI（Claude）のメッセージ、時間。
 * バックエンドは DEV=1 で動かす（/api/dev/* は DEV=1 のときだけ）。手順は back/src/judge/README.md。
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

async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.json() as Promise<T>;
}

function fmt(value: number | null | undefined, digits = 2) {
  return value === null || value === undefined ? "-" : value.toFixed(digits);
}

export function DevPage() {
  const canvasRef = useRef<WritingCanvasHandle>(null);
  const [strokeCount, setStrokeCount] = useState(0);
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [statusError, setStatusError] = useState("");
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [selected, setSelected] = useState(0);
  const [showResultPage, setShowResultPage] = useState(false);
  const [error, setError] = useState("");
  const [brush, setBrush] = useState<Brush>(loadBrush);

  const loadStatus = useCallback(async () => {
    try {
      setStatus(await getJson<Status>("/api/dev/status"));
      setStatusError("");
    } catch (e) {
      setStatusError(`${String(e)}（バックエンドを DEV=1 で動かしていますか？）`);
    }
  }, []);

  useEffect(() => {
    // 最初に 1 回だけ状態を読む（読み終わったら画面を更新する）
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadStatus();
  }, [loadStatus]);

  async function handleConfirm() {
    const drawing = canvasRef.current?.exportDrawing();
    if (!drawing) return;
    setSending(true);
    setError("");
    const started = performance.now();
    try {
      // 本番の画面と同じ確定（15 秒で打ち切る）
      const saved = await saveDrawing(drawing, "開発者");
      const elapsedMs = Math.round(performance.now() - started);
      let judgment: Judgment | null = null;
      let judgmentError = "";
      try {
        judgment = await getJson<Judgment>(`/api/dev/judgments/${saved.id}`);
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

  if (showResultPage && current) {
    // 本番の結果の画面（シェアも本番と同じ）
    return (
      <ResultPage
        result={current.saved}
        drawingImage={current.drawingImage}
        onAgain={() => setShowResultPage(false)}
      />
    );
  }

  return (
    <div className="dev">
      <main>
        <h1>開発者用の確認ページ</h1>
        <BrushPicker value={brush} onChange={(b) => { setBrush(b); saveBrush(b); }} disabled={sending} />
        <WritingCanvas ref={canvasRef} disabled={sending} brush={brush} onChange={(count) => setStrokeCount(count)} />
        <div className="actions">
          <button type="button" onClick={() => canvasRef.current?.clear()} disabled={strokeCount === 0 || sending}>
            消去
          </button>
          <button type="button" onClick={() => canvasRef.current?.undo()} disabled={strokeCount === 0 || sending}>
            1つ戻る
          </button>
          <button type="button" onClick={handleConfirm} disabled={strokeCount === 0 || sending}>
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
      <h2>判定の中身（judgments/&lt;id&gt;.json）</h2>
      <table className="dev-table">
        <tbody>
          <tr>
            <th>メッセージ</th>
            <td>
              {j.degraded ? "テンプレートの文" : "Claude が書いた文"}
              {j.comment_retried ? "（1 回書き直させた）" : ""}
              {j.ai_timeout ? "（時間切れ）" : ""}
              {j.ai_error ? "（AI の失敗）" : ""}
              <div className="dev-muted">
                {j.impression_required === false
                  ? "印象には触れなくてよい（アルゴリズムだけで決まるレア）"
                  : `印象「${LABELS[j.impression.id] ?? j.impression.id}」に必ず触れる`}
                {j.comment_retry_reasons?.map((r) => <div key={r}>書き直させた理由: {r}</div>)}
              </div>
            </td>
          </tr>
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
            <th>とても強いか</th>
            <td>
              {imp.strong ? <b>とても強い</b> : "ふつう"}（確率 {fmt(top, 3)} ／ 境目 {fmt(imp.threshold, 3)}、
              {imp.threshold_source === "adaptive"
                ? `本番の確率から（${imp.threshold_n} 件、計算値 ${fmt(imp.threshold_raw, 3)}）`
                : `.json の値（まだ ${imp.threshold_n ?? 0} 件）`}）
            </td>
          </tr>
          <tr>
            <th>特別な書き方</th>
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
