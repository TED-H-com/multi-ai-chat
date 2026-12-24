# Chrome Web Store publishing recovery

GitHub Releases, GitHub Pages and the Chrome Web Store are published separately.
A GitHub release does not change the Store listing. The listing is updated only
when the **Chrome Web Store** workflow uploads a package and Google approves it.

## Publishing identity

The workflow signs in to Google Cloud with Workload Identity Federation. No
service-account key exists. Configuration read back on 2026-12-23 (UTC):

| Item | Value |
|---|---|
| Google Cloud project | `multi-ai-chat-cws-261222` (number `308170900248`) |
| Workload identity pool | `github-actions`, location `global` |
| Provider | `multi-ai-chat` |
| Service account | `multi-ai-chat-cws-publisher@multi-ai-chat-cws-261222.iam.gserviceaccount.com` |
| GitHub environment | `chrome-web-store`, with a required reviewer |

The project is dedicated to this identity. The provider accepts a GitHub token
only when all of the following match:

- repository ID `1201748219` and owner ID `342602074`
- ref `refs/heads/master`
- workflow `TED-H-com/multi-ai-chat/.github/workflows/chrome-web-store.yml@refs/heads/master`
- event `workflow_dispatch`
- environment `chrome-web-store`

The project that held the previous identity, `gen-lang-client-0134339345`, could
no longer be reached with the publisher's Google account. Every run failed at
Google STS with `invalid_target` before any upload. The identity was rebuilt in
the dedicated project above on 2026-12-23, and the three `GCP_*` variables of the
GitHub environment were updated together. The extension ID and publisher ID did
not change.
[Run 51254353488](https://github.com/TED-H-com/multi-ai-chat/actions/runs/51254353488)
passed Google authentication with the new identity.

## Register the service account once

The Chrome Web Store API rejects the service account with HTTP 403 until the
publisher links it. Nothing can be uploaded before that.

1. Open the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole)
   with the publishing Google account.
2. Open **Account**.
3. Under the service account setting, add
   `multi-ai-chat-cws-publisher@multi-ai-chat-cws-261222.iam.gserviceaccount.com`
   and save.

A publisher can link one service account. Replace the earlier entry if one is
shown. Google documents the setting under
[service accounts](https://developer.chrome.com/docs/webstore/service-accounts).

## Check access, then submit

Run the read-only check first. It makes one status request and uploads nothing.

```sh
gh workflow run chrome-web-store.yml --ref master -f publish_mode=status-only
```

Approve the deployment to the `chrome-web-store` environment when the run asks
for review. A successful run shows access to the existing item and its current
Store state in the run summary.

Then submit the release. Enter the exact version in `public/manifest.json`.

```sh
gh workflow run chrome-web-store.yml --ref master -f version=0.5.3 -f publish_mode=automatic
```

`automatic` publishes to all users as soon as Google approves the review.
`staged` waits for a manual release after approval. `upload-only` uploads a
draft without submitting it.

The workflow checks Google authentication and item access before it installs
dependencies. It then verifies the source, confirms that the committed `dist/`
is current, builds the archive and compares it with the committed release
checksum. `staged` and `automatic` stop if no checksum is committed for that
version. The run then loads the packaged extension in Chromium and runs
`npm run test:browser` against local provider pages. It refreshes the
short-lived token, rechecks the Store state and uploads. It submits only after
the upload response confirms the expected version.

## When a run stops

| Summary | Meaning | Action |
|---|---|---|
| Google authentication preflight `failure` | The provider rejected the GitHub token | See the next section |
| Publisher access `failure` with HTTP 403 | The service account is not linked to the publisher | Register it as described above |
| A submission is pending or staged | Google is reviewing an earlier package, or an approved one awaits release | Wait for the review, or cancel that submission in the dashboard |
| Upload version not confirmed | The Store accepted the upload but has not reported its version | Run `status-only`, then submit again once the draft shows the expected version |
| `not-confirmed` | A request was sent and its result is unknown | Run `status-only` before trying again |
| Checksum mismatch | The archive built in the run differs from `store/multi-ai-chat-store-v<version>.zip.sha256` | Rebuild `dist/` from the release commit and compare. Do not replace the checksum to make the run pass |
| No committed release checksum | `staged` or `automatic` was requested for a version without `store/multi-ai-chat-store-v<version>.zip.sha256` | Commit the checksum with the release, or use `upload-only` for a draft |
| Browser test failed | The packaged extension did not complete the local two-turn check in Chromium | Nothing was uploaded. Run `npm run test:browser` locally and fix the cause |

The client never repeats a timed-out upload or publish request on its own, and
it does not replace a pending or staged submission. If the item has a policy
warning or was taken down, only `status-only` and `upload-only` are allowed.

## If Google authentication fails

Inspect the resources before changing anything. Use the Google account that owns
the project.

```sh
gcloud iam workload-identity-pools describe github-actions \
  --location=global --project=multi-ai-chat-cws-261222
gcloud iam workload-identity-pools providers describe multi-ai-chat \
  --workload-identity-pool=github-actions --location=global \
  --project=multi-ai-chat-cws-261222
gcloud iam service-accounts get-iam-policy \
  multi-ai-chat-cws-publisher@multi-ai-chat-cws-261222.iam.gserviceaccount.com \
  --project=multi-ai-chat-cws-261222
```

The provider must be `ACTIVE` and its condition must list the six restrictions
above. The service account must grant `roles/iam.workloadIdentityUser` to the
pool principal set for repository ID `1201748219`. Google keeps a deleted pool
or provider restorable for 30 days. See the
[pool and provider guide](https://docs.cloud.google.com/iam/docs/manage-workload-identity-pools-providers).

Do not broaden the condition to make an identity error go away. The service
account can publish for the whole publisher account, so the restrictions are
the only thing that ties it to this workflow. If the identity has to move
again, update `GCP_PROJECT_ID`, `GCP_WORKLOAD_IDENTITY_PROVIDER` and
`GCP_SERVICE_ACCOUNT` together and link the new service account in the
dashboard.

## Test the client offline

```sh
node --test test/chromeWebStore.test.mts test/packageExtension.test.mts
```

These tests run the real shell client against simulated Store responses. They
do not prove access to the live publisher. Only a successful `status-only` run
does.

## Manual alternative

Upload the ZIP from the GitHub release in the Developer Dashboard and submit it
there. Verify its SHA-256 against the release checksum first. This route needs
the publishing Google account as well.
