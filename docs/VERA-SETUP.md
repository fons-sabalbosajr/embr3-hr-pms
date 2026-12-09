# VERA — Setup

VERA (Virtual Environmental Response Assistant) runs on the **central VERA platform** at
`embr3-onlinesystems.cloud`. Its AI models and keys, knowledge library, guardrails, access to
DTRMS data, and monitoring are all managed there, in the VERA admin. DTRMS keeps only two pieces:

| Piece | File | Job |
| --- | --- | --- |
| Token route | `server/routes/veraPluginRoutes.js` → `GET /api/vera-plugin/token` | Tells VERA who the signed-in user is (their `userType`), signed with `VERA_SIGNING_SECRET` |
| Loader | `front-end/src/components/VeraPlugin/DtrmsVera.jsx` + `front-end/src/vera-plugin/` | Loads VERA's chat widget: as a staff assistant on HomePage, as a guest assistant on the sign-in and request pages |

The plugin files come from the VERA repo (`embr3-vera_ai`, `integrations/vera-plugin`). Don't
edit them here: update them by running its installer again
(`node integrations/vera-plugin/install.mjs <path-to-embr3-hr-pms> dtrms`).

## Configuration

| Where | Variable | Value |
| --- | --- | --- |
| `front-end/.env.production` (in git) | `VITE_VERA_CHAT_KEY` | the public key `vk_dtrms_…` from **VERA → VERA Chat Gateway → DTRMS**. Empty = VERA stays hidden |
| VPS `server/.env` (never in git) | `VERA_SIGNING_SECRET` | the signing secret from the same page; it is shown only once, when the key is issued |
| `front-end/.env` (local development only) | `VITE_VERA_WIDGET_SRC` | `http://localhost:5000/api/chat/widget.js` to use a VERA running on your PC |

After changing `VERA_SIGNING_SECRET` on the VPS, restart the API with
`pm2 restart embr3-hr-api --update-env`. Clicking **Issue key** in VERA again creates a new
secret, so update `server/.env` whenever you do that.

## What each user gets

VERA decides this from the role DTRMS sends, under **VERA → Account User Management → role lists**:
`developer` gets record-level answers, `administrator` gets counts and totals, and `co-admin`,
`guest` and demo accounts get library answers only. On the public pages, everyone is a guest.

## Knowledge

DTRMS's how-to help is in [vera-knowledge/](vera-knowledge/), as Markdown files uploaded in
**VERA → RAG Knowledge**. Edit the files there and upload them again; DTRMS itself no longer reads them.

## Troubleshooting

The browser console shows `[vera-plugin] …` messages. In DevTools → Network, the
`vera-plugin/token` request tells you the cause:

| Result | Cause |
| --- | --- |
| 401 | The user isn't signed in, or the account isn't approved or verified |
| 503 | `VERA_SIGNING_SECRET` is missing on the server |
| "The sign-in token from this system is invalid" in the chat | The secret doesn't match VERA's current DTRMS key |
| No VERA button at all | `VITE_VERA_CHAT_KEY` was empty at build time, or VERA is turned off for DTRMS in the Chat Gateway |

## Not part of the chat

Some DTRMS features carry VERA's name but run inside DTRMS: the email-ownership check that holds
portal requests (`server/utils/veraEmailCheck.js`), the payslip self-service readiness check
(`server/utils/veraPayslipReadiness.js`), and AC-No name matching when importing DTR logs.
