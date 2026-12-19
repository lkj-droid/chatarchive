// Built-in demo data ("Load sample data") so the vault can be explored without an export file.

function c(id, provider, title, created, messages) {
  const msgs = messages.map((m, i) => ({ id: `${id}-m${i + 1}`, role: m[0], text: m[1], createdAt: created + i * 60000 }));
  const text = msgs.map((m) => m.text).join("\n");
  return {
    id, provider, title,
    createdAt: created, updatedAt: created + msgs.length * 60000,
    messages: msgs, messageCount: msgs.length, charCount: text.length,
    wordCount: text.split(/\s+/).filter(Boolean).length,
  };
}

const DAY = 86400000;
const NOW = Date.parse("2026-12-18T10:00:00Z");

export const sampleConversations = [
  c("chatgpt:sample-refund", "chatgpt", "Refund policy for physical goods — draft", NOW - 12 * DAY, [
    ["user", "Draft a short, friendly refund policy for a small candle store. Window: 30 days, item unused, buyer pays return shipping."],
    ["assistant", "Here is a draft you can paste into your returns page:\n\n**30-Day Returns**\nWe want you to love your candle. If it isn't right, return it within 30 days of delivery for a full refund. Items must be unused and in their original packaging. Return shipping is paid by the customer. Once we receive the parcel, refunds are issued within 5 business days to the original payment method.\n\nWant a separate version for damaged or wrong items?"],
    ["user", "Yes, add a damaged-on-arrival clause and keep it under 120 words."],
    ["assistant", "**30-Day Returns**\nIf a candle isn't right for you, return it within 30 days of delivery. Items must be unused and in original packaging; return shipping is paid by the customer. Refunds go back to the original payment method within 5 business days of arrival.\n\n**Damaged or wrong item?**\nSend a photo within 7 days of delivery and we will ship a replacement free of charge — no return needed.\n\nTotal: 82 words."],
  ]),
  c("claude:sample-ko-copy", "claude", "한국어 마케팅 카피 검토 — 겨울 한정 세트", NOW - 5 * DAY, [
    ["user", "아래 카피를 한국어로 자연스럽게 다듬어줘. 너무 광고 문구 같지 않게, 담백하게.\n\n\"Warm up your winter nights with our limited holiday set — 30% off this week only.\""],
    ["assistant", "제안드립니다:\n\n“겨울 밤, 조금 더 따뜻하게. 한정 홀리데이 세트를 이번 주에만 30% 할인해 드립니다.”\n\n포인트: ‘Warm up’을 직역하지 않고 ‘따뜻하게’로 옮겨 담백하게 유지했고, ‘limited’의 희소성은 ‘이번 주에만’에 실었습니다. Murmur(무드 있는 톤) 버전도 필요하면 말씀해 주세요."],
    ["user", "좋아. 15자 이내 제목 후보 5개도 줘."],
    ["assistant", "15자 이내 제목 후보:\n1. 겨울 밤 한정 세트\n2. 다른 겨울, 30% 할인\n3. 한정 홀리데이 세트\n4. 겨울밤 30% 할인\n5. 포근한 겨울 한정\n\n각 후보는 11~13자입니다."],
  ]),
  c("chatgpt:sample-sql", "chatgpt", "SQL query for weekly retention cohort", NOW - 2 * DAY, [
    ["user", "Write a SQL query for weekly retention: for each signup week, show the share of users active in weeks 1, 2 and 3 after signup. Tables: users(id, created_at), events(user_id, occurred_at)."],
    ["assistant", "```sql\nWITH cohorts AS (\n  SELECT id AS user_id,\n         date_trunc('week', created_at)::date AS signup_week\n  FROM users\n),\nactivity AS (\n  SELECT c.user_id, c.signup_week,\n         floor(extract(epoch FROM (e.occurred_at - c.signup_week)) / 604800)::int AS week_no\n  FROM cohorts c\n  JOIN events e ON e.user_id = c.user_id\n)\nSELECT signup_week,\n       count(DISTINCT user_id) AS cohort_size,\n       round(100.0 * count(DISTINCT user_id) FILTER (WHERE week_no = 1) / count(DISTINCT user_id), 1) AS w1_pct,\n       round(100.0 * count(DISTINCT user_id) FILTER (WHERE week_no = 2) / count(DISTINCT user_id), 1) AS w2_pct,\n       round(100.0 * count(DISTINCT user_id) FILTER (WHERE week_no = 3) / count(DISTINCT user_id), 1) AS w3_pct\nFROM activity\nGROUP BY signup_week\nORDER BY signup_week;\n```\nThis is PostgreSQL syntax. Week 0 is the signup week itself; for week 1, 2 and 3 I subtract the cohort week and divide by 7 days."],
    ["user", "What if signups happened mid-week? Shouldn't the cohort start on the signup date?"],
    ["assistant", "Good catch. For a classic cohort you can use the signup date itself, not the Monday of that week:\n\nReplace `c.signup_week` in the interval with each user's `created_at`:\n```sql\nfloor(extract(epoch FROM (e.occurred_at - u.created_at)) / 604800)::int AS week_no\n```\nThen group by `date_trunc('week', created_at)::date` only for presentation. That way week 1 always means 7–13 days after signup."],
  ]),
];

export const samplePrompts = [
  { id: "p_sample_1", title: "회의록 3줄 요약", body: "아래 회의록을 3줄로 요약해줘. ① 결정된 것 ② 다음 할 일(담당자 포함) ③ 남은 쟁점 순서로.\n\n{{meeting_notes}}", tags: ["ko", "summary"], createdAt: NOW - 6 * DAY, updatedAt: NOW - 6 * DAY },
  { id: "p_sample_2", title: "Cold email rewrite", body: "Rewrite this cold email to be under 90 words, concrete, and free of hype words. Keep the offer and the one question at the end.\n\n{{email}}", tags: ["sales"], createdAt: NOW - 3 * DAY, updatedAt: NOW - 3 * DAY },
  { id: "p_sample_3", title: "Code review checklist", body: "Review the diff below. List only real problems, ordered by severity, with a one-line fix for each: {{diff}}", tags: ["dev"], createdAt: NOW - 1 * DAY, updatedAt: NOW - 1 * DAY },
];
