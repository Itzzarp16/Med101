# Firebase backup (abhishekmed101.space)

Runs the site and API on Firebase only. In Google Cloud Shell:

    npx -y firebase-tools login --no-localhost
    curl -fsSL https://raw.githubusercontent.com/Itzzarp16/Med101/react-rebuild/scripts/deploy-backup.sh -o deploy-backup.sh
    bash deploy-backup.sh

Delete lines in ~/backup.env you have no value for. Leave CRON_SECRET out: the daily job stays on Vercel only.
Redeploy after code changes, or this copy falls behind.
