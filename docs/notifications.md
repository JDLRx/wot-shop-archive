# Sale alerts

For duplicate or missing mail, compare `dispatchSaleNotifications`, `dispatchSaleEndingNotifications`, and `dispatchPendingSaleNotifications` in `src/lib/notifications.ts`. Inspect `notificationLogs` in `src/db/schema.ts` for the `(saleId, subscriptionId, notificationType)` key (`"sale_started"` or `"ending_soon"`). A claim can exist before SMTP accepts a message.

Trace manual intent from `src/app/api/admin/sales/route.ts` through the next scheduled scan. Check that opting out of delivery sets both `notifiedAt` and `endingNotifiedAt` so it survives retries and the 24-hour reminder pass. For timing, inspect `getSaleWindowState` and `getEndingSoonWindowState` in `src/lib/normalize.ts`.

Test with a fixed clock and mocked SMTP. Include one successful recipient, one failure and a rerun with no new articles. Check concurrent claims, short/unknown-end sales, late-discovered sales, and interruption separately. Route tests alone cannot establish delivery guarantees.
