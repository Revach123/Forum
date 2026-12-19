# פורום

פורום דיונים בסגנון בית מדרש: רשימת פורומים ושרשורים, תגובות, חיפוש בכל ההודעות, תגיות נושא,
כניסה בקוד למייל למשתמשים מורשים, ניהול (פורומים, דיונים, הודעות, משתמשים), סוכן פיתוח ועותק לא מקוון לדיסק און קי.

- `index.html` - הפורום (דף הנחיתה). הניהול באותו דף: `#/admin`.
- `functions/api/forum.js` - ה-API (Cloudflare Pages Functions + D1).
- `functions/api/_shared/mailer.js` - שליחת קודי כניסה במייל דרך Google Apps Script.
- `offline/` - צופה לא מקוון וסקריפט עדכון ל-Windows.
- `.claude/agent.md`, `.claude/guard.sh` - מדריך סוכן הפיתוח ובדיקת הגבולות שלו.

## הקמה ב-Cloudflare (Workers)

הפרויקט נפרס כ-Worker עם קבצים סטטיים (`wrangler.jsonc`, `worker.js`): `/api/forum` מגיע ל-API, כל השאר - קבצים.

1. Workers & Pages ← Create ← Import a repository ← הריפו הזה. Build command: ריק. Deploy command: `npx wrangler deploy`.
2. מסד הנתונים: `forum_db` (binding `DB`). בפריסה הראשונה wrangler יוצר אותו לבד, ואחר כך מתחבר אליו לפי השם. הטבלאות נוצרות לבד.
3. Settings ← Variables and Secrets (נשמרים בין פריסות):
   - `MAIL_SCRIPT_URL` - כתובת ה-Apps Script (Web app) ששולח את המיילים.
   - `MAIL_SCRIPT_SECRET` (Secret) - הסוד המשותף עם הסקריפט.
   - `MAIL_FROM` (לא חובה) - כתובת השולח.
4. אחרי ההקמה: להיכנס ל-`#/admin` בקוד הניהול, להחליף קוד (`#/admin/code`) ולהוסיף משתמשים מורשים (`#/admin/users`).

אין בריפו סודות, כתובות מייל או מזהי מסד - הכול מוגדר ב-Cloudflare.
