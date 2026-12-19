#!/usr/bin/env bash
# בדיקת גבולות לסוכן הפיתוח: מותר לשנות רק את קבצי הפורום (ראו .claude/agent.md).
# שימוש: bash .claude/guard.sh [בסיס]   (ברירת מחדל: origin/main)
# יוצא עם שגיאה (ולא דוחפים / לא ממזגים!) אם יש שינוי בכל קובץ אחר, או אם הריפו אינו ריפו הפורום.
set -u
url="$(git remote get-url origin 2>/dev/null || true)"
if ! printf '%s' "$url" | grep -Eiq 'Revach123/forum(\.git)?$'; then
  echo "BLOCKED: this is not the forum repository ($url)"; exit 1
fi
base="${1:-origin/main}"
git fetch -q origin main 2>/dev/null || true
if ! git rev-parse -q --verify "$base^{commit}" >/dev/null; then
  echo "BLOCKED: cannot read $base - run: git fetch origin main"; exit 1
fi
allowed='^(index\.html|functions/api/forum\.js|offline/.*|assets/.*|\.claude/agent\.md)$'
changed="$( { git diff --name-only "$base"...HEAD; git diff --name-only; git diff --name-only --cached; git ls-files --others --exclude-standard; } | sort -u | sed '/^$/d')"
bad="$(printf '%s\n' "$changed" | grep -Ev "$allowed" || true)"
if [ -n "$bad" ]; then
  echo "BLOCKED: changes outside the forum files are not allowed:"; printf '  %s\n' $bad
  exit 1
fi
echo "OK: only forum files changed:"; printf '  %s\n' $changed
