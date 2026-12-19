# Open issues

## Reference client still drops a failed computer reply silently

The `computer_reply_failsafe` build fixes the production client
(`src/client_game.ts`: visible status-row error plus bounded automatic
retries) and the server fallback for Stockfish/Maia opponents
(`server/sessions.js`). The same silent early return still exists in the
offline-capable reference client (`src/controller.ts`,
`scheduleComputerMove` with `serverSend` for the classic opponent): when
the server rejects the `computerMove` action it only logs
"server action failed" and leaves the board locked on the computer's
turn. Nothing in production reaches that path (the app bundle uses
`startClientGame`; `startGame` with `serverSend` is only exercised by
tests such as `tests/server_game.test.ts`), so no user is affected, but
the reference client should get the same error-plus-retry treatment.
Fixing it means mirroring the `sendComputerAction`/`continueComputerSend`
machinery and its status-row rendering in `src/controller.ts` with tests
in `tests/server_game.test.ts`.
