// שליחת מיילים (קודי כניסה) דרך Google Apps Script שמשמש "שולח" פשוט.
// ההגדרות נקראות ממשתני סביבה ב-Cloudflare Pages, ולא נשמרות בריפו (הריפו ציבורי):
//   MAIL_SCRIPT_URL    - כתובת הפריסה של ה-Apps Script (Web app)
//   MAIL_SCRIPT_SECRET - סוד משותף (Secret), זהה לסוד שבמאפייני הסקריפט
//   MAIL_FROM          - (לא חובה) כתובת השולח, אם הוגדרה ב"שלח דואר בתור" בחשבון שמריץ את הסקריפט
// בלי כתובת או סוד - מחזיר null (הקוד שקורא מחזיר שגיאת mail_failed).
// הסקריפט מקבל: { type:"send", secret, messages:[{ to, subject, html, text, from? }] } ומחזיר { ok, sent }.

export async function sendViaScript(env, messages) {
  const url = String(env.MAIL_SCRIPT_URL || "").trim();
  const secret = String(env.MAIL_SCRIPT_SECRET || "").trim();
  if (!url || !secret) return null;
  const from = String(env.MAIL_FROM || "").trim();
  let sent = 0;
  for (let i = 0; i < messages.length; i += 50) {
    const resp = await fetch(url, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "send", secret, messages: messages.slice(i, i + 50).map((m) => (from ? { from, ...m } : m)) }),
    });
    const j = await resp.json().catch(() => ({}));
    if (!resp.ok || !j.ok) throw new Error("apps_script_send_" + (j.error || resp.status));
    sent += j.sent || 0;
  }
  return sent;
}
