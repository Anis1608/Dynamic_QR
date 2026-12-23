const QRCode = require("qrcode");
const path = require("path");

const targetUrl = process.argv[2];
const outputName = process.argv[3] || "qr-code";

if (!targetUrl) {
  console.log("Usage:");
  console.log("  node generate-qr.js <FIXED_REDIRECT_URL> [output-name]");
  console.log("Example:");
  console.log("  node generate-qr.js https://your-domain.com/go my-print-qr");
  process.exit(1);
}

try {
  const parsed = new URL(targetUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("URL must start with http:// or https://");
  }
} catch (err) {
  console.error("Invalid URL:", err.message);
  process.exit(1);
}

const safeName = outputName.replace(/[^a-zA-Z0-9_-]/g, "") || "qr-code";
const svgPath = path.join(__dirname, `${safeName}.svg`);
const pngPath = path.join(__dirname, `${safeName}.png`);

async function main() {
  const options = {
    errorCorrectionLevel: "H",
    margin: 4,
    width: 1200,
    color: {
      dark: "#000000",
      light: "#FFFFFF"
    }
  };

  await QRCode.toFile(svgPath, targetUrl, { ...options, type: "svg" });
  await QRCode.toFile(pngPath, targetUrl, { ...options, type: "png" });

  console.log("QR code generated successfully!");
  console.log("Encoded fixed URL:", targetUrl);
  console.log("Print-ready SVG :", svgPath);
  console.log("Print-ready PNG :", pngPath);

  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(targetUrl)) {
    console.warn(
      "\nWARNING: You used localhost! A phone cannot open localhost.\n" +
        "Before printing, deploy server.js to a live public domain and regenerate with that URL."
    );
  }
}

main().catch((err) => {
  console.error("Failed to generate QR code:", err);
  process.exit(1);
});
