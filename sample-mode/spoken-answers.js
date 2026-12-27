// Spoken answers for the phone receptionist's sample mode: opening hours, prices and services,
// worded to be read aloud.
const { money } = require('./helpers');
const { parseService, serviceById, plainService } = require('./understanding');

// ---------- spoken answers ----------
function hoursSpoken() {
  return `We're open Monday to Wednesday from 9 AM to 6 PM, Thursday to Saturday from 9 AM to 7 PM, and Sunday from 10 AM to 5 PM.`;
}

/** An answer from the spa's info (prices, hours, location...), or "" for anything else. @param {string} text */
function infoReply(text) {
  const q = text.toLowerCase();
  if (/price|cost|how much|charge|rates?\b|menu/.test(q)) {
    const s = parseService(q);
    if (s) {
      // parseService only returns ids from business.json.
      const svc = /** @type {Service} */ (serviceById(s));
      return `The ${plainService(svc)} is ${money(svc.price)}, and it takes about ${svc.minutes} minutes. Would you like me to check a time for you?`;
    }
    return "Our Swedish massage is 9,500 Jamaican dollars, deep tissue is 11,000, and the 90 minute hot stone massage is 14,500. Facials are 8,000, and nails start at 3,500 for a manicure. Is there one you'd like to book?";
  }
  if (/hours|open|clos(e|ing)|what time do you/.test(q)) return `${hoursSpoken()} Can I help you book something?`;
  if (/where|located|address|location|directions/.test(q))
    return "We're at 12 Main Street in Ocho Rios, and there's free parking behind the building. Anything else I can help with?";
  if (/park/.test(q)) return "Yes, there's free parking behind the building. Anything else I can help with?";
  if (/walk[- ]?in/.test(q))
    return "For nails we can sometimes take walk-ins, but for massages and facials it's best to book. Would you like me to check a time?";
  if (/cancel(lation)? policy|cancel|no[- ]show|reschedul/.test(q))
    return "Cancellation is free up to 24 hours before. Later cancellations or no-shows are charged 50 percent. Is there a booking you'd like to change?";
  if (/deposit/.test(q))
    return 'No deposit is needed for a single booking. You just pay at the spa. Would you like to book something?';
  if (/pay|card|cash|credit|debit/.test(q))
    return 'We accept cash, debit and credit cards, paid at the spa. No deposit is needed for single bookings.';
  if (/gift|voucher/.test(q))
    return 'Yes, we sell gift vouchers at the front desk and online. They make a lovely present. Anything else I can help with?';
  if (/pregnan|prenatal|expecting/.test(q))
    return 'Congratulations! We do have a prenatal massage option on request. I can book it and add a note so your therapist is ready. Which day would suit you?';
  if (/who (are|is) (your|the) (therapist|staff)|therapists|your team/.test(q))
    return 'Tamara does deep tissue and sports massage, Andre does hot stone and couples massage, and Keisha looks after facials, manicures and pedicures. Would you like to book with one of them?';
  return '';
}

module.exports = { hoursSpoken, infoReply };
