"use strict";

/** An error whose text may be shown to the user. `field` puts it next to that input. */
const fail = (status, message, field) => Object.assign(new Error(message), { status, field });
const notFound = () => fail(404, "Not found."); // the same for "missing" and "not yours"

module.exports = { fail, notFound };
