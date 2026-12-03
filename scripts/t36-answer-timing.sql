-- T36: "first words under 1 s" - read-only measurement from the timing rows
-- the app already sends (T36 part 1, #291). answer_ms = end of the person's
-- sentence to the first sound of the real answer; reply_ms = the reply text
-- reaching the phone. Run before and after a change; compare the same window.
-- Baseline (3 Dec 2026, first 3 turns carrying answer_ms): answer 4.1 s / 5.8 s / 25.2 s,
-- reply 3.0 s / 4.5 s / 8.0 s.
select
  date_trunc('day', created_at)                                                        as day,
  count(*)                                                                             as turns,
  count(details->>'answer_ms')                                                         as with_answer,
  percentile_cont(0.5) within group (order by (details->>'answer_ms')::int)           as answer_p50_ms,
  percentile_cont(0.9) within group (order by (details->>'answer_ms')::int)           as answer_p90_ms,
  count(*) filter (where (details->>'answer_ms')::int < 1000)                          as answer_under_1s,
  percentile_cont(0.5) within group (order by (details->>'reply_ms')::int)            as reply_p50_ms,
  percentile_cont(0.5) within group (order by ((details->>'answer_ms')::int - (details->>'reply_ms')::int)) as voice_fetch_p50_ms
from audit_log
where action = 'voice_turn_timing' and created_at > now() - interval '14 days'
group by 1 order by 1 desc;
