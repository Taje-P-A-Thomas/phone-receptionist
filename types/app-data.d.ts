// The phone receptionist's saved data and live calls (state.js). Global names for the JSDoc
// comments; only used by the type check (npm run typecheck).

/** One appointment (db.data.bookings). */
interface Booking {
  id: string;
  status: 'confirmed' | 'cancelled';
  customer: string;
  phone: string;
  /** The service's name, e.g. "Swedish massage (60 min)". */
  service: string;
  /** JMD. */
  price: number;
  minutes: number;
  /** YYYY-MM-DD in the spa's timezone. */
  date: string;
  /** HH:MM, 24-hour. */
  time: string;
  /** The start time in minutes after midnight. */
  startMin: number;
  /** The team member. */
  staff: string;
  notes: string;
  /** The call it was booked on. */
  callId?: string;
  createdAt: string;
  /** Built-in sample (kept by the daily reset). */
  sample?: boolean;
}

/** A message for the front desk to call back (db.data.messages). */
interface FrontDeskMessage {
  id: string;
  name: string;
  phone: string;
  reason: string;
  urgency: string;
  callId?: string;
  createdAt: string;
  sample?: boolean;
}

/** One line of a call's transcript. */
interface TranscriptLine {
  who: 'agent' | 'caller';
  text: string;
  at: string;
}

/** The call notes Claude writes when a call ends (agent.js summaryTool). */
interface CallSummary {
  caller_name: string;
  reason: string;
  outcome: string;
  summary: string;
  follow_up: string;
  sentiment: string;
}

/** A finished call for the owner's call log (db.data.calls). */
interface CallLog extends CallSummary {
  id: string;
  caller: string;
  via: string;
  startedAt: string;
  endedAt: string;
  seconds: number;
  /** How many times the caller spoke. */
  turns: number;
  /** Closed because it sat idle (the tab was closed without hanging up). */
  closedIdle?: boolean;
  transcript: TranscriptLine[];
  sample?: boolean;
}

/** Everything the phone receptionist saves. */
interface PhoneData {
  bookings: Booking[];
  messages: FrontDeskMessage[];
  calls: CallLog[];
}

/** A live call between turns (calls in state.js). */
interface LiveCall {
  id: string;
  /** Caller ID. */
  caller: string;
  /** "browser" or "phone". */
  via: string;
  /** The conversation as sent to Claude. */
  messages: ClaudeMessageParam[];
  transcript: TranscriptLine[];
  /** What the receptionist did, e.g. "Booked Signature facial". */
  outcomes: string[];
  startedAt: string;
  lastSeen: number;
  /** The signed-in member whose workspace the call belongs to, or null (signed out, or the phone line). */
  workspace?: string | null;
  /** Set once the caller is done (end_call). */
  ended?: boolean;
  /** The call log, once written. */
  finished?: CallLog;
}

/** Something that happened in a turn, shown in the call panel (a booking, a message). */
interface CallEvent {
  type: string;
  text: string;
}

/** A service from business.json. */
type Service = (typeof import('../business.json'))['services'][number];
