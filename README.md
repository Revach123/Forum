# פורום

פורום דיונים בסגנון בית מדרש: רשימת פורומים ושרשורים, תגובות, חיפוש בכל ההודעות, תגיות נושא,
כניסה בקוד למייל למשתמשים מורשים, ניהול (פורומים, דיונים, הודעות, משתמשים), סוכן פיתוח ועותק לא מקוון לדיסק און קי.

- `index.html` - הפורום (דף הנחיתה). הניהול באותו דף: `#/admin`.
- `functions/api/forum.js` - ה-API (Cloudflare Pages Functions + D1).
- `functions/api/_shared/mailer.js` - שליחת קודי כניסה במייל דרך Google Apps Script.
- `offline/` - צופה לא מקוון וסקריפט עדכון ל-Windows.
- `.claude/agent.md`, `.claude/guard.sh` - מדריך סוכן הפיתוח ובדיקת הגבולות שלו.

## הקמה ב-Cloudflare Pages

הפרויקט נפרס ב-Cloudflare Pages: הקבצים הסטטיים מהשורש, וה-API מ-`functions/api/forum.js` (בכתובת `/api/forum`).

1. Workers & Pages ← Create ← Pages ← Connect to Git ← הריפו הזה. Build command: ריק. Output directory: `/`.
2. Settings ← Bindings ← D1 database: שם המשתנה `DB` (מסד נפרד לפורום). הטבלאות נוצרות לבד.
3. Settings ← Variables and Secrets (נשמרים בין פריסות):
   - `MAIL_SCRIPT_URL` - כתובת ה-Apps Script (Web app) ששולח את המיילים.
   - `MAIL_SCRIPT_SECRET` (Secret) - הסוד המשותף עם הסקריפט.
   - `MAIL_FROM` (לא חובה) - כתובת השולח.
4. אחרי ההקמה: להיכנס ל-`#/admin` בקוד הניהול, להחליף קוד (`#/admin/code`) ולהוסיף משתמשים מורשים (`#/admin/users`).

אין בריפו סודות, כתובות מייל או מזהי מסד - הכול מוגדר ב-Cloudflare.
