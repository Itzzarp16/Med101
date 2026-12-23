# Firebase backup (abhishekmed101.space)

Runs the site and API on Firebase only. Deploy from Google Cloud Shell:

    git clone -b react-rebuild https://github.com/Itzzarp16/Med101.git && cd Med101   # or: cd Med101 && git pull
    cp -n backup/env.example ~/backup.env && nano ~/backup.env      # first time only
    npm ci && npm run build
    npm --prefix backup/node install
    python3 -m venv backup/python/venv && backup/python/venv/bin/pip install -r backup/python/requirements.txt
    npx -y firebase-tools login --no-localhost
    npx -y firebase-tools functions:secrets:set BACKUP_ENV --data-file ~/backup.env   # when values change
    npx -y firebase-tools deploy --only functions,hosting

Delete lines you have no value for. Leave CRON_SECRET out: the daily job stays on Vercel only.
Redeploy after code changes, or this copy falls behind.
