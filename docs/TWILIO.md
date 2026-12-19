# Connecting a real phone number (Twilio)

The browser demo and a real phone line share the same agent. `server.js` already has the phone route, `/twilio/voice`. It stays switched off until `TWILIO_AUTH_TOKEN` is set.

## How a call flows

1. Someone dials the Twilio number. Twilio sends `POST /twilio/voice` with the caller's number and a `CallSid`.
2. The app answers with TwiML: `<Say>` the greeting, then `<Gather input="speech">` to listen.
3. Twilio turns the caller's speech into text and posts it back as `SpeechResult`.
4. The app runs the same Claude agent (`takeTurn`) and answers with the next `<Say>` and `<Gather>`.
5. When the agent calls `end_call`, the app says goodbye and sends `<Hangup/>`. The call notes are written the same way as in the browser.

Every request must carry a valid `X-Twilio-Signature`, checked with your auth token, so nobody else can drive the agent or run up API costs.

## Setup

1. Create a Twilio account and buy a voice-capable number. Twilio charges for the number each month and for every minute of each call, and speech recognition is billed per use, so check current prices for Jamaica with the client first.
2. Deploy this app and note its public address, for example `https://taje-phone-receptionist.vercel.app`.
3. Add these variables to the service:
   - `TWILIO_AUTH_TOKEN`: from the Twilio console (Account info). Treat it like a password.
   - `PUBLIC_URL`: the public address above, so signatures match the address Twilio calls.
   - `TWILIO_VOICE` (optional): a Twilio voice name. The default is `Polly.Joanna-Neural`.
4. In the Twilio console, open the number. Under **Voice configuration**, set **A call comes in** to Webhook, `https://YOUR-APP/twilio/voice`, HTTP POST. Set **Call status changes** to `https://YOUR-APP/twilio/status` so call notes close when the caller hangs up.
5. Call the number.

## Going further

- **Lower delay, natural interruptions**: Twilio ConversationRelay streams speech over a WebSocket instead of one request per turn. Point it at a small WebSocket route that calls `takeTurn` and streams the reply text back. Vercel functions support WebSockets, but a call can't last longer than the function's time limit (5 minutes on the free plan), so this would need a paid plan or a separate always-on server.
- **Transfer to a person**: add a `transfer_call` tool that answers with `<Dial>` to the front desk number during opening hours.
- **SMS confirmation**: after `book_appointment`, send a text with Twilio's Messages API. Get the business owner's agreement on what is texted to customers first.
- **Recording**: only with the caller's consent and a clear notice at the start of the call, following local law.
