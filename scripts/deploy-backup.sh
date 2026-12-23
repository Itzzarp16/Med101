#!/usr/bin/env bash
# Med101 emergency backup -> https://med101-1.firebaseapp.com
# Re-run any time to refresh the backup with the latest react-rebuild code.
# Does not touch Vercel, GitHub or med101.space.
set -euo pipefail

WORK=$(mktemp -d)
git clone --depth 1 -b react-rebuild https://github.com/Itzzarp16/Med101 "$WORK/app"
cd "$WORK/app"

# On the backup address, sign in on the same domain (works even if Vercel is down).
sed -i "s|authDomain: 'auth.med101.space',|authDomain: ['med101-1.firebaseapp.com', 'backup.abhishekmed101.space', 'abhishekmed101.space'].includes(location.hostname) ? location.hostname : 'auth.med101.space',|" src/lib/firebase.js
grep -q "'backup.abhishekmed101.space'" src/lib/firebase.js || { echo "firebase.js changed, stopping"; exit 1; }

# Send .web.app visitors to the address where Google sign-in works.
sed -i "0,/<head>/s|<head>|<head><script>if(location.hostname==='med101-1.web.app')location.replace('https://med101-1.firebaseapp.com'+location.pathname+location.search)</script>|" index.html

cat > firebase.json <<'JSON'
{
  "hosting": {
    "public": "dist",
    "rewrites": [{ "source": "**", "destination": "/index.html" }],
    "headers": [
      { "source": "**", "headers": [{ "key": "X-Robots-Tag", "value": "noindex" }] },
      { "source": "/@(|index.html|sw.js|version.json)", "headers": [{ "key": "Cache-Control", "value": "no-cache" }] }
    ]
  }
}
JSON

npm ci
npm run build

if [ "${1:-}" = "--build-only" ]; then echo "Built in $WORK/app/dist"; exit 0; fi
npx --yes firebase-tools deploy --only hosting --project med101-1
echo "Backup live: https://med101-1.firebaseapp.com"
