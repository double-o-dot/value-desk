# Value Desk

A small static web app for value-investing homework, backed by a Google Sheet.

| Screen | What it does |
|---|---|
| **Watchlist** | Fair value, required margin of safety and buy price per stock. Live prices come from `GOOGLEFINANCE` in the sheet. Status: 매수 구간 (price ≤ buy price), 근접 (within 10%), 대기. |
| **DCF** | Reverse DCF (growth the price implies) and forward DCF (fair value on your own growth view), scenarios and a growth × discount-rate sensitivity grid. Sends the fair value to the Watchlist. |
| **Checklist** | 23 pre-buy questions in six areas, with a free data source for each. Answers are saved to the sheet per stock and date. |
| **Tool map** | Each Valley feature, whether it is needed, and the free tool that replaces it. |

The app is plain HTML, CSS and JavaScript modules. There is no build step.

## How it fits together

```
GitHub Pages (this repo)  ──POST JSON──▶  Apps Script web app  ──▶  Google Sheet "Value Desk"
        ▲                                                            관심종목 · 점검 문항 · 점검 기록 · Valley 기능 대체
        └── localStorage: API URL + token (never committed)
```

Until it is connected, the app runs on demo data kept in the browser.

## Connect your sheet

1. Open the **Value Desk** spreadsheet → **Extensions → Apps Script**.
2. Replace the contents of `Code.gs` with [`apps-script/Code.gs`](apps-script/Code.gs) and save.
3. **Project Settings → Script Properties → Add property**: `TOKEN` = a long random string (for example the output of `openssl rand -hex 24`).
4. **Deploy → New deployment → Web app**. Execute as: **Me**. Who has access: **Anyone**. Authorize when asked.
5. Copy the `/exec` URL. In the app, open **Settings**, paste the URL and the token, then **Test and save**.

After editing `Code.gs` later, use **Deploy → Manage deployments → Edit → New version** so the URL stays the same.

### Security notes

- The token is the only thing protecting the sheet. Keep it out of the repository, screenshots and chats.
- The token is sent in the POST body, never in a URL.
- The script reads and writes only the spreadsheet it is bound to.
- To revoke access, change `TOKEN` in Script Properties (or archive the deployment).

## Sheet layout

| Tab | Columns |
|---|---|
| 관심종목 | 티커, 종목명, 시세 코드, 현재가 (formula), 적정가, 요구 안전마진, 매수 가격 (formula), 매수 가격 대비 (formula), 상태 (formula), 핵심 가정, 매수 근거, 틀렸다고 볼 조건, 업데이트 |
| 점검 문항 | 번호, 영역, 질문, 선택지 (`|` separated, negative first), 데이터 출처, 메모 |
| 점검 기록 | 날짜, 티커, 번호, 답, 점수 (0–1), 메모 |
| Valley 기능 대체 | Header on row 8, data from row 9: 단계, Valley 기능, 하는 일, 필요도, 무료 대체 수단, 대체 난이도, 바로가기 (HYPERLINK), 메모 |

Questions and the tool map are edited in the sheet; the app reads them on every load.

## DCF model

- Revenue per share grows for N years at a constant rate, or a fading rate that ends at one third of the start.
- Net margin and FCF conversion move in a straight line from today's values to your year-N targets.
- Shares grow by the dilution rate, so per-share growth is lower than company growth.
- Value per share = discounted FCF during the years (optional) + exit multiple × year-N FCF (or earnings) discounted + net cash per share.
- Reverse DCF solves for the growth that makes this value equal today's price (bisection).

The output is only as good as the inputs. It is a way to make assumptions explicit, not a price forecast or investment advice.

## Run locally

```sh
python3 -m http.server 8000
# open http://localhost:8000
```
