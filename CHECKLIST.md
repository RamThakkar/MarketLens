# MarketLens development checklist

**Goal** — Open one uncluttered screen before the market opens, see the most important levels, and record my own view. Keep the assistant focused on chart evidence, risk awareness and practice. Exclude trade calls, order placement and P&L prompts.

**Current milestone** — Step 2, verify the NIFTY 50 data source. Step 1 is complete for the historical preview only. The remaining steps are a proposed sequence. Check off a step after its acceptance check passes.

## 1. Verify the offline NIFTY 50 map

- [x] Show the previous session’s high, low and close, the previous completed week’s pivot, CPR as one band, R1 and S1. Allow hiding levels and exporting them.
- [x] Keep the official daily record separate from the final minute’s closing price. Exclude the current session and the incomplete week.
- [x] Show weekly, daily and hourly context. Keep the 1-minute and 5-minute views independently zoomable through the timeframe controls.
- [x] Label the NIFTY replay and the four simulated markets. Count separate price visits without claiming a rejection.
- [x] Run the [offline tests](tests/levels.test.cjs) and check the seven reference values and CPR boundaries against a separate calculation for all six NIFTY prep dates.

Checked on 21 December 2026 using the [preview](README.md) at commit `8d6bb2c`. All eight tests passed. All 42 reference values and both CPR boundaries on each date matched a decimal calculation from the same archived daily records. This checks arithmetic only. Independent feed verification is still open.

## 2. Verify the NIFTY 50 daily source

- [ ] Start with the NIFTY 50 spot index. Check whether Angel One provides the required daily records for this instrument. Keep authentication outside the repository.
- [ ] Record the instrument, trading date, timestamp, time zone, data source and closing-price convention. Derive the weekly bar from completed sessions.
- [ ] Compare the previous day and week’s high, low and close against an independent reference. Include a Monday, a midweek day and a session following a holiday.
- [ ] Reconcile differences before rounding. Handle missing, duplicate, stale, incomplete or mismatched records explicitly.

**Pass when** every displayed reference can be traced to its source and the app flags unusable data instead of silently substituting sample prices.

## 3. Automate morning preparation

- [ ] Generate a dated snapshot before the NIFTY open. Proposed target is 09:08 IST on trading days. Show the last successful update and any delay.
- [ ] Keep the prior-session levels fixed. Add the actual opening value separately once confirmed.
- [ ] Show nearby levels first and let the user copy the map in one click.

**Pass when** a normal day, a holiday and a failed refresh each show the correct state without manual edits.

## 4. Test the decision routine

- [ ] Rehearse a full session with the existing plan, journal and pause check. Capture the bias, evidence, invalidation and nearest obstacle before the outcome.
- [ ] Allow up to three separate decisions per session, including waiting and sitting out. Preserve the original plan when adding reflections.
- [ ] Apply the trend-first preference. Separate a countertrend scalp from a possible reversal. Leave the exact double-confirmation rule open until defined.
- [ ] Support fast blind replay with larger candles, a single decision and a 30-minute reveal on request.

**Pass when** a review can distinguish a change in price structure from a change in confidence without generating an entry instruction.

## 5. Deploy privately on AWS

- [ ] Choose the simplest hosting and scheduled-update design after the feed is verified. Check credit eligibility and expected cost before provisioning.
- [ ] Add access controls, a budget alert, protected credentials and a rollback procedure. Decide whether the journal stays local or needs private sync.

**Pass when** private access, refresh failures, cost alerts and rollback have been tested.

## 6. Expand coverage one market at a time

- [ ] Bank NIFTY — verify the index identifier and daily closes.
- [ ] Gold and crude oil — choose exchange, units, instrument, expiry, settlement and rollover conventions for each.
- [ ] Bitcoin — choose venue, quote currency and daily and weekly cutoffs for continuous trading.

**Pass when** each market independently passes the source and freshness checks in steps 2 and 3 before its simulated label is removed.

## 7. Evaluate optional AI assistance

- [ ] Start with the written playbook and recorded decisions. Keep calculations deterministic and show the evidence behind a review question.
- [ ] Compare the prompts with the user’s own reasoning on unseen charts. Track adherence, skipped decisions and premature exits separately from outcomes.

**Pass when** the assistant can challenge the user’s view in a few lines, acknowledge missing evidence and avoid trading instructions.
