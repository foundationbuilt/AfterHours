/* Shared site data: one place to update pool base prices and the financing application link.
   Read by /pools (Build & Price) and /financing (payment calculator and Apply buttons). */
window.AH = {
  POOL_TIERS: {
    private:   { name: "Private",   price: 45000 },
    social:    { name: "Social",    price: 52500 },
    gathering: { name: "Gathering", price: 60000 }
  },
  FINANCING_URL: "https://www.lyonfinancial.net/apply/?lid=11-05548"
};
