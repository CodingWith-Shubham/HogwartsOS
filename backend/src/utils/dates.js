const IST_OFFSET = 5.5 * 60 * 60 * 1000;

/**
 * Calendar day in India as YYYY-MM-DD, whatever the server's timezone. '' when unreadable.
 * Accepts Dates, ISO strings, YYYY-MM-DD and DD/MM/YYYY.
 */
export const dayOf = (value) => {
    if (!value) return "";
    if (typeof value === "string") {
        const text = value.trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
        const indian = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
        if (indian && Number(indian[2]) > 12) return "";
        if (indian) return `${indian[3]}-${indian[2].padStart(2, "0")}-${indian[1].padStart(2, "0")}`;
    }
    const time = new Date(value).getTime();
    return Number.isNaN(time) ? "" : new Date(time + IST_OFFSET).toISOString().slice(0, 10);
};

export const today = () => dayOf(new Date());

export const addDays = (day, count) => {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + count);
    return date.toISOString().slice(0, 10);
};

/** Same date `count` months later. The 31st falls back to the last day of shorter months. */
export const addMonths = (day, count) => {
    const [year, month, date] = day.split("-").map(Number);
    const last = new Date(Date.UTC(year, month + count, 0)).getUTCDate();
    return new Date(Date.UTC(year, month - 1 + count, Math.min(date, last))).toISOString().slice(0, 10);
};

export const inRange = (day, from, to) => Boolean(day) && (!from || day >= from) && (!to || day <= to);

/** Reads ?startDate and ?endDate, ignoring anything that is not a plain date. */
export const rangeFrom = (query) => {
    const read = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? String(value) : "");
    return { from: read(query.startDate), to: read(query.endDate) };
};
