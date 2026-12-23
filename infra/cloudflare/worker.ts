import { Container, getContainer } from "@cloudflare/containers";

// (A) コンテナからの外向き通信を Worker で受けるために必要
export { ContainerProxy } from "@cloudflare/containers";

interface Env {
  BACKEND: DurableObjectNamespace<Backend>;
  ASSETS: Fetcher;
  DRAWINGS: R2Bucket; // (B) wrangler.jsonc の r2_buckets
  DB: D1Database; // (B) wrangler.jsonc の d1_databases
  ANTHROPIC_API_KEY?: string; // (F) wrangler secret。無ければ AI なし（テンプレートの文）
  TURNSTILE_SECRET_KEY?: string; // (H) wrangler secret。確定のときに人間かを確かめる
  BACKEND_WORKERS?: string; // (G) wrangler.jsonc の vars。uvicorn のプロセスの数
  [name: string]: unknown; // (G) そのほかの vars（PASS_TO_CONTAINER で選んで渡す）
}

async function verifyTurnstile(request: Request, env: Env): Promise<boolean> {
  const token = request.headers.get("X-Turnstile-Token");
  if (!token || !env.TURNSTILE_SECRET_KEY) return false; // キーが無いときも通さない
  const form = new FormData();
  form.append("secret", env.TURNSTILE_SECRET_KEY);
  form.append("response", token);
  const ip = request.headers.get("CF-Connecting-IP");
  if (ip) form.append("remoteip", ip);
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: form,
    });
    const data = (await res.json()) as { success: boolean };
    return data.success;
  } catch {
    return false;
  }
}

const PASS_TO_CONTAINER = ["SOCK_IMAGE_BASE_URL", "JUDGE_AI_BUDGET_S", "LLM_TIMEOUT_S"];

// バックエンドが保存を頼む先。実在しない名前で、Worker の中で受け取る（公開されない）
const STORE_HOST = "ito.store";

// back/src/storage.py の _KEY_PATTERN と同じ
const KEY_PATTERN = /^[a-z0-9_-]+(\/[a-z0-9_.-]+)+$/;

// /db/query で通す SQL（念のため必要なものだけ）
const ALLOWED_SQL = [/^\s*INSERT\s+INTO\s+drawings\b/i, /^\s*SELECT\b/i];

// (I) コンテナへ渡す口。ここに無い /api/* は Worker で 404 にし、コンテナを起こさない
// バックエンドに口を足したら、ここにも 1 行足す（足さないと本番だけ 404 になる）
// 記録の ID は uuid4().hex の 32 桁の 16 進（back/src/share.py の _ID_PATTERN と同じ）
const ID = "[0-9a-f]{32}";
const API_ROUTES: { method: string; path: RegExp }[] = [
  { method: "POST", path: /^\/api\/drawings$/ }, // 確定（Turnstile で確かめる）
  { method: "PUT", path: new RegExp(`^/api/drawings/${ID}/card$`) }, // シェア用のカードを預ける
  { method: "GET", path: new RegExp(`^/api/share/${ID}$`) }, // シェアのページ
  { method: "GET", path: new RegExp(`^/api/cards/${ID}\\.jpg$`) }, // シェアのカード（og:image）
  { method: "GET", path: new RegExp(`^/api/analysis/(status|judgments/${ID})$`) }, // 分析ツール
  { method: "GET", path: /^\/api\/health$/ }, // 起こす用
];

function isKnownApi(request: Request, pathname: string): boolean {
  // HEAD は GET と同じ口で受ける（X などのクローラーが先に HEAD で確かめることがあるため）
  const method = request.method === "HEAD" ? "GET" : request.method;
  return API_ROUTES.some((route) => route.method === method && route.path.test(pathname));
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

// (C) バックエンドからの依頼を受ける口
async function handleStore(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);

  if (url.pathname.startsWith("/objects/")) {
    const key = decodeURIComponent(url.pathname.slice("/objects/".length));
    if (!KEY_PATTERN.test(key) || key.includes("..")) {
      return json({ error: "invalid key" }, 400);
    }

    switch (request.method) {
      case "PUT":
        await env.DRAWINGS.put(key, await request.arrayBuffer());
        return new Response(null, { status: 204 });
      case "DELETE":
        await env.DRAWINGS.delete(key);
        return new Response(null, { status: 204 });
      case "GET": {
        const object = await env.DRAWINGS.get(key);
        if (!object) return json({ error: "not found" }, 404);
        const headers = new Headers();
        object.writeHttpMetadata(headers);
        headers.set("etag", object.httpEtag);
        return new Response(object.body, { headers });
      }
      default:
        return json({ error: "method not allowed" }, 405);
    }
  }

  if (url.pathname === "/db/query" && request.method === "POST") {
    let sql: unknown;
    let params: unknown;
    try {
      ({ sql, params = [] } = (await request.json()) as { sql?: unknown; params?: unknown });
    } catch {
      return json({ error: "invalid json" }, 400);
    }
    if (typeof sql !== "string" || !Array.isArray(params)) {
      return json({ error: "sql must be a string and params an array" }, 400);
    }
    if (!ALLOWED_SQL.some((pattern) => pattern.test(sql))) {
      return json({ error: "sql not allowed" }, 403);
    }
    try {
      const { results } = await env.DB.prepare(sql).bind(...params).all();
      return json({ results });
    } catch (error) {
      return json({ error: String(error) }, 500);
    }
  }

  return json({ error: "not found" }, 404);
}

export class Backend extends Container<Env> {
  defaultPort = 8000;
  sleepAfter = "5m";

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // (D) コンテナに渡す環境変数。ITO_STORE_URL があるとバックエンドは Worker 経由で保存する
    // (F) secret と vars は env にしか入らないので、ここで渡す（無いものは渡さない）
    this.envVars = {
      ITO_STORE_URL: `http://${STORE_HOST}`,
      ...(env.ANTHROPIC_API_KEY ? { ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY } : {}),
      // (G) uvicorn は WEB_CONCURRENCY の数だけプロセスを立てる
      WEB_CONCURRENCY: env.BACKEND_WORKERS ?? "1",
    };
    for (const name of PASS_TO_CONTAINER) {
      const value = env[name];
      if (typeof value === "string" && value !== "") this.envVars[name] = value;
    }
  }
}

// (E) クラスの中に static で書くと登録されないので、必ず外で代入する
Backend.outboundByHost = {
  [STORE_HOST]: (request: Request, env: unknown) => handleStore(request, env as Env),
};

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api/")) {
      // (I) 知らない口・違うメソッドは、コンテナを起こさずに断る
      if (!isKnownApi(request, url.pathname)) {
        return json({ error: "not found" }, 404);
      }
      // (H) 確定はコンテナに渡す前に Turnstile で確かめる（ボットならコンテナを起こさない）
      if (url.pathname === "/api/drawings" && request.method === "POST") {
        if (!(await verifyTurnstile(request, env))) {
          return json({ error: "turnstile failed" }, 403);
        }
      }
      const container = getContainer(env.BACKEND, "backend");
      return container.fetch(request);
    }

    // (F) トップを開いたら、裏でコンテナを起こしておく（画面の表示は待たせない）
    // if (request.method === "GET" && url.pathname === "/") {
    //   ctx.waitUntil(wakeBackend(env));
    // }

    return env.ASSETS.fetch(request);
  },
};

// コンテナに /api/health を送る。眠っていれば、これで起動が始まる
async function wakeBackend(env: Env): Promise<void> {
  try {
    const container = getContainer(env.BACKEND, "backend");
    const response = await container.fetch(new Request("http://backend/api/health"));
    await response.body?.cancel();
  } catch (error) {
    console.warn("コンテナを起こせませんでした", error);
  }
}