// A quote at the foot of each printed page (28 Nov 2026, the owner: "in the bottom write some best intraday or investing quotes").
// Short, well-known lines, each with the person it is usually credited to; one per month, and one for the year page.
export const QUOTES = [
  { text: "Plan the trade, and trade the plan.", by: "Traders' maxim" },
  { text: "Cut your losses short and let your profits run.", by: "Attributed to David Ricardo" },
  { text: "Risk comes from not knowing what you're doing.", by: "Warren Buffett" },
  { text: "The trend is your friend until the end when it bends.", by: "Ed Seykota" },
  { text: "Don't focus on making money; focus on protecting what you have.", by: "Paul Tudor Jones" },
  { text: "Price is what you pay. Value is what you get.", by: "Warren Buffett" },
  { text: "Know what you own, and know why you own it.", by: "Peter Lynch" },
  { text: "In investing, what is comfortable is rarely profitable.", by: "Robert Arnott" },
  { text: "The four most dangerous words in investing are: 'This time it's different.'", by: "Sir John Templeton" },
  { text: "The stock market is a device for transferring money from the impatient to the patient.", by: "Warren Buffett" },
  { text: "Amateurs think about how much they can make. Professionals think about how much they could lose.", by: "Trading wisdom" },
  { text: "Discipline is the bridge between goals and accomplishment.", by: "Jim Rohn" },
];
export const YEAR_QUOTE = { text: "It never was my thinking that made the big money for me. It always was my sitting.", by: "Jesse Livermore" };
export const quoteFor = (month) => QUOTES[(Number(month) - 1 + 12) % 12];
