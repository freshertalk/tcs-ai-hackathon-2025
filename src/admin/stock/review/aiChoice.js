// Who a review panel asks (1 Jan 2027, the owner: "whatever is selected as default model that will be the default model to answer
// across all the pages"). The server names the AI page's default model as `choices.lead`, and says in `choices.auto` whether a
// review may start without a press (a paid model does not, unless the owner allowed it).

/** The company picked in the panel, else the default one. */
export const companyOf = (choices, pid) => choices.companies.find((c) => c.id === (pid || (choices.lead || choices.companies[0] || {}).id)) || null;

/** What a press sends: nothing for the default model (its fallbacks then hold too), else the company and model named. */
export const askWho = (choices, company, model) => (choices.lead && company && company.id === choices.lead.id && (!model || model === choices.lead.model) ? {} : { provider: company.id, model });

/** A company in the list: which is the default, and what it costs. */
export const companyLabel = (choices, c) => `${c.name}${choices.lead && choices.lead.id === c.id ? " · default" : ""} ${c.free ? "(free)" : "(paid)"}`;

export const SETUP = "Choose the default model and save its key on the AI page to get the review.";
