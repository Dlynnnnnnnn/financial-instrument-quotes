export const synthesisSchema = `
CREATE TABLE IF NOT EXISTS hotspot_items (
  symbol text NOT NULL, fingerprint text NOT NULL, title text NOT NULL, summary text NOT NULL, source text NOT NULL, source_url text NOT NULL,
  published_at timestamptz, fetched_at timestamptz NOT NULL, cleaning_version integer NOT NULL DEFAULT 1, PRIMARY KEY(symbol, fingerprint)
);
CREATE TABLE IF NOT EXISTS analysis_runs (
  id text PRIMARY KEY, symbol text NOT NULL, cache_key text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), payload jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS analysis_by_stock ON analysis_runs(symbol, created_at DESC);
CREATE INDEX IF NOT EXISTS analysis_by_cache ON analysis_runs(cache_key, created_at DESC);
CREATE TABLE IF NOT EXISTS analysis_events (
  run_id text NOT NULL REFERENCES analysis_runs(id) ON DELETE CASCADE, event_id text NOT NULL, payload jsonb NOT NULL, PRIMARY KEY(run_id,event_id)
);
`;

export function createSynthesisStore(query) {
  return {
    async saveHotspots(symbol, items, fetchedAt) {
      const { fingerprint, cleanAnalysisText }=await import('./synthesis-core.js');
      for(const item of items) await query(`INSERT INTO hotspot_items(symbol,fingerprint,title,summary,source,source_url,published_at,fetched_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT(symbol,fingerprint) DO UPDATE SET fetched_at=EXCLUDED.fetched_at`,
        [symbol,fingerprint(item.url+item.title+item.summary),item.title,cleanAnalysisText(item.summary),item.source,item.url,item.publishedAt,fetchedAt]);
    },
    async listHotspots(symbol,from,to) {
      return query(`SELECT fingerprint AS id,title,summary,source,source_url AS url,published_at AS "publishedAt",fetched_at AS "fetchedAt" FROM hotspot_items
        WHERE symbol=$1 AND (published_at BETWEEN ($2::date::timestamp AT TIME ZONE 'Asia/Shanghai') AND (($3::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai') OR
        (published_at IS NULL AND fetched_at BETWEEN ($2::date::timestamp AT TIME ZONE 'Asia/Shanghai') AND (($3::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai'))) ORDER BY published_at DESC NULLS LAST LIMIT 10`,[symbol,from,to]);
    },
    async saveRun(run) {
      await query(`WITH saved AS (INSERT INTO analysis_runs(id,symbol,cache_key,created_at,payload) VALUES($1,$2,$3,$4,$5::jsonb) RETURNING id)
        INSERT INTO analysis_events(run_id,event_id,payload) SELECT saved.id,e->>'id',e FROM saved,jsonb_array_elements($6::jsonb) e`,
        [run.id,run.symbol,run.cacheKey,run.generatedAt,JSON.stringify(run),JSON.stringify(run.events)]);
    },
    async getRun(id) { return (await query('SELECT payload FROM analysis_runs WHERE id=$1',[id]))[0]?.payload??null; },
    async latest(cacheKey) { return (await query('SELECT payload FROM analysis_runs WHERE cache_key=$1 ORDER BY created_at DESC LIMIT 1',[cacheKey]))[0]?.payload??null; },
    async history(symbol) { return (await query('SELECT payload FROM analysis_runs WHERE symbol=$1 ORDER BY created_at DESC LIMIT 5',[symbol])).map(({payload:r})=>({id:r.id,symbol:r.symbol,name:r.name,from:r.from,to:r.to,generatedAt:r.generatedAt,mode:r.mode,integratedScore:r.scores.integratedScore,upsideBias:r.scores.upsideBias,downsideBias:r.scores.downsideBias,dataQuality:r.dataQuality})); },
  };
}
