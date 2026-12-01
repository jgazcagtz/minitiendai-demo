// Firestore (Admin SDK) returns timestamp fields as Timestamp objects — NOT
// JS Dates. Verified against @google-cloud/firestore 8.6.0:
//   timestamp instanceof Date === false
//   Date.parse(timestamp) === NaN            (String(ts) is "[object Object]")
//   new Date(timestamp).getTime() === NaN    (valueOf() is a padded STRING)
//   Number(timestamp) === 63930416400.123     (a number, and NOT epoch millis)
// A test double that hands back the very Date a caller wrote hides every bug
// of that class, so mock DBs convert Dates on write through this helper and
// server code must parse them with api/lib/timestamp.js (toMillis() first).
//
// This double mirrors the real class surface — including the string valueOf
// — so every wrong way of reading a timestamp fails here the way it fails in
// production.

// JS dates count from 1970; the real valueOf counts from year 0.
const SECONDS_FROM_YEAR_ZERO_TO_EPOCH = 62135596800;

export function timestampLike(date) {
    const millis = date.getTime();
    const seconds = Math.floor(millis / 1000);
    const nanoseconds = Math.round((millis - seconds * 1000) * 1e6);
    const like = {
        toDate: () => new Date(millis),
        toMillis: () => millis,
        isEqual: (other) => Boolean(other) && typeof other.toMillis === 'function' && other.toMillis() === millis,
        toProto: () => ({ secondsValue: seconds, nanosValue: nanoseconds }),
        valueOf: () => `${String(seconds + SECONDS_FROM_YEAR_ZERO_TO_EPOCH).padStart(12, '0')}.${String(nanoseconds).padStart(9, '0')}`
    };
    // Own enumerable fields like the real instance; getters on the object.
    Object.defineProperties(like, {
        _seconds: { value: seconds, enumerable: true },
        _nanoseconds: { value: nanoseconds, enumerable: true },
        seconds: { get: () => seconds },
        nanoseconds: { get: () => nanoseconds }
    });
    return Object.freeze(like);
}

function isTimestampLike(value) {
    return Boolean(value) && typeof value.toMillis === 'function' && typeof value.toDate === 'function';
}

/** Deep-converts every Date in a value to the Timestamp shape Firestore returns. */
export function toFirestoreShape(value) {
    if (value instanceof Date) return timestampLike(value);
    // Already a Timestamp (read back and written again): keep it intact.
    if (isTimestampLike(value)) return value;
    if (Array.isArray(value)) return value.map(toFirestoreShape);
    if (value && Object.getPrototypeOf(value) === Object.prototype) {
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, toFirestoreShape(item)]));
    }
    return value;
}
