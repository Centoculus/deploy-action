# Centoculus deploy marker for GitHub Actions

Reports a deploy to [Centoculus](https://centoculus.com). Incidents that begin shortly after a
deploy then show "Deploy v2.4.1 at 14:02" in the app, so you see at a glance whether a release
caused the outage. The monitor and server pages list the latest deploys below their history.

## Usage

1. In Centoculus, create an API token under **My account → API tokens** with the scope
   **Deployments: write**.
2. Store it in your repository as the secret `CENTOCULUS_TOKEN`.
3. Add a step after your deploy:

```yaml
name: Deploy

on:
  push:
    tags: ['v*']

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      # … build and deploy your application …

      - name: Report deploy to Centoculus
        uses: centoculus/deploy-action@v1
        with:
          token: ${{ secrets.CENTOCULUS_TOKEN }}
          service: shop
          environment: production
          # Optional: tie it to one monitor or server (UUID from the app or API)
          # monitor-id: 9b1d6c2e-…
```

On a tag push the tag becomes the version (`v2.4.1`); otherwise the short commit SHA. Commit
and the link to the workflow run are filled in automatically.

## Inputs

| Input | Default | |
| --- | --- | --- |
| `token` | required | API token with `deployments:write` |
| `version` | tag name or short SHA | version that went live |
| `service` | | deployed service or application |
| `environment` | | e.g. `production`, `staging` |
| `commit` | `github.sha` | commit hash |
| `url` | link of the workflow run | link shown with the marker |
| `description` | | free text |
| `monitor-id` | | monitor (UUID) the deploy belongs to |
| `server-id` | | server (UUID) the deploy belongs to |
| `base-url` | `https://app.centoculus.com/api/v1` | API address for white-label and own domains |
| `fail-on-error` | `true` | `false` only warns when Centoculus cannot be reached |

Without `monitor-id` and `server-id` the deploy concerns every monitor and server of the account.

## Outputs

| Output | |
| --- | --- |
| `deployment-id` | UUID of the reported deploy marker |

Answers 429 and 5xx are retried with backoff. The action has no dependencies and runs on Linux,
macOS and Windows runners.

## Other CI systems

Use the CLI from [`@centoculus/sdk`](https://github.com/centoculus/centoculus-js):

```sh
npx @centoculus/sdk deploy --version "$CI_COMMIT_TAG" --service shop --environment production
```

## License

MIT
