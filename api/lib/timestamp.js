// Firestore returns timestamp fields as Timestamp objects — NOT JS Dates.
// Verified against @google-cloud/firestore 8.6.0: `timestamp instanceof Date`
// is false, `Date.parse(timestamp)` is NaN and `new Date(timestamp)` is an
// invalid Date. Any server path that reads back a date it (or another server
// path) wrote MUST go through this helper; a `new Date(value)` round-trip only
// works against test doubles that hand the original Date back.
//
// Unparseable values resolve to 0 (= "no date"), so callers that treat 0 as
// "never happened" keep their fail-closed meaning.

export function timestampMillis(value) {
    if (value === undefined || value === null || value === '') return 0;
    if (typeof value.toMillis === 'function') {
        try {
            const millis = value.toMillis();
            return Number.isFinite(millis) ? millis : 0;
        } catch {
            return 0;
        }
    }
    if (value instanceof Date) return value.getTime();
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
}
