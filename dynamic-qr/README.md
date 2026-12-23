# Dynamic QR Redirect Script

Ek **static printable QR code** system — QR code ek hi baar print karo (wo kabhi nahi badlega), aur uske piche ka destination link admin panel ya `links.json` se kabhi bhi change karo!

## Features
- **3 Redirect Modes**
  1. `Single`: Sabhi scans ko ek hi link pe bhejo (kabhi bhi badal sakte ho).
  2. `Rotate`: List ke links pe ek-ek karke bhejo (`1 -> 2 -> 3 -> 1...`).
  3. `Random`: Har scan pe list se ek random link kholega.
- **Multiple QR Slugs**: Ek hi server se alag-alag printed QR manage karo (`/go/main`, `/go/menu`, `/go/offer`, etc.).
- **No Browser Caching**: HTTP `302` + `Cache-Control: no-store` headers lage hain, isliye phones purana link cache nahi karte.
- **Print-Ready QR Download**: High error-correction (`H`) ke sath SVG (vector) aur 1200px PNG download.
- **Optional Password Protection**: `ADMIN_KEY` env variable set karke admin panel secure kar sakte ho.

## Local Run Kaise Kare
```powershell
cd d:\Anis\extract_pka\dynamic-qr
npm install
npm start
```
Phir browser me kholo:
- Admin Dashboard: `http://localhost:3000/`
- Fixed Redirect URL: `http://localhost:3000/go` (ya `/go/main`)

## Standalone QR Generate Kaise Kare (CLI)
```powershell
node generate-qr.js https://your-live-domain.com/go main-qr
```
Isse `main-qr.svg` aur `main-qr.png` ban jayenge (printing ke liye SVG best hai).

## Print Karne Se Pehle Sabse Zaroori Baat
- **`localhost` wala QR kabhi print mat karna!** Phone pe `localhost` nahi khulta.
- Pehle is folder ko kisi live public URL pe host karo (e.g. **Render**, **Railway**, **VPS**, ya apna domain).
- Host karte waqt `ADMIN_KEY` environment variable zaroor set karna taaki koi aur aapka redirect link change na kar sake.
- Us live domain wale `/go` URL ka QR generate karke print karo. Uske baad jab bhi link badalna ho, sirf Admin Dashboard me update karo — QR kabhi nahi badlega!

### Example Hosting Command (Linux/Render/Railway)
- **Build Command**: `npm install`
- **Start Command**: `npm start`
- **Environment Variable**: `ADMIN_KEY=your-strong-secret-pin`
- **Health Check Path**: `/health`
