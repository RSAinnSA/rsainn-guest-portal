
const RSAINN_CONFIG = Object.freeze({
    supabaseUrl: "https://befaraubaoagixpynjvi.supabase.co",
    supabaseKey: "sb_publishable_sXnx0W2JDwtlxF5DhxT2Wg_gguF5ODY",

    brandName: "RSAinn",
    websiteUrl: "https://rsainn.co.za",
    defaultProperty: "driftsands-108",
    timezone: "Africa/Johannesburg",
    locale: "en-ZA",

    colors: {
        primary: "#0F2B26",
        secondary: "#1E433B",
        gold: "#D4AF37",
        cream: "#F4EFE6",
        rust: "#8C1D18",
        navy: "#16213E"
    }
});

const db = window.supabase.createClient(
    RSAINN_CONFIG.supabaseUrl,
    RSAINN_CONFIG.supabaseKey
);
