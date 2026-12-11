/* Shared site data: one place to update pool base prices, the financing application link and the illustrative
   payment-estimate assumptions. Read by /pools (Build & Price) and /financing (calculator and Apply buttons). */
window.AH = {
  POOL_TIERS: {
    private:   { name: "Private",   price: 45000 },
    social:    { name: "Social",    price: 52500 },
    gathering: { name: "Gathering", price: 60000 }
  },
  FINANCING_URL: "https://www.lyonfinancial.net/apply/?lid=11-05548",
  /* Illustrative payment estimates (never an offered rate): /pools monthly figures and the /financing calculator defaults */
  FINANCE: { APR_PERCENT: 7, TERM_YEARS: 15 }
};
