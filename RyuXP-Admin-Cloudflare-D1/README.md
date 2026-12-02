# RyuXP Admin — Cloudflare Workers + D1

ชุดเริ่มต้นระบบหลังบ้านสำหรับ `admin.ryuxp.online` และ API `api.ryuxp.online`

## ภายในชุดนี้
- `admin/index.html` — Admin Dashboard (CSS และ JavaScript รวมใน HTML)
- `worker/src/index.js` — Cloudflare Worker API
- `worker/schema.sql` — โครงสร้างฐานข้อมูล D1
- `worker/wrangler.toml` — ตัวอย่างการตั้งค่า Wrangler

## 1) สร้าง D1
ติดตั้ง Wrangler และล็อกอิน Cloudflare ก่อน จากนั้น:

```bash
cd worker
npx wrangler d1 create ryuxp-db
```

นำ `database_id` ที่ได้ไปแทน `REPLACE_WITH_YOUR_D1_DATABASE_ID` ใน `wrangler.toml`

รัน schema:

```bash
npx wrangler d1 execute ryuxp-db --remote --file=./schema.sql
```

## 2) ตั้งค่า Admin credentials
ตั้งค่าอีเมลและรหัสผ่านผ่าน Cloudflare Worker Secrets:

```bash
npx wrangler secret put ADMIN_EMAIL
npx wrangler secret put ADMIN_PASSWORD
```

**หมายเหตุ:** การล็อกอินในโค้ดชุดนี้ใช้ตาราง `admins` จึงต้องสร้างบัญชีผู้ดูแลครั้งแรกด้วยคำสั่งด้านล่าง โดยใช้ค่าจาก secret `ADMIN_EMAIL` และ `ADMIN_PASSWORD` ที่ตั้งไว้ให้ตรงกันไม่ได้โดยอัตโนมัติ (Worker Secrets อ่านจาก Wrangler CLI ไม่ได้) — วิธีที่แนะนำคือสร้าง hash ผ่านสคริปต์ seed ที่ให้ไว้ด้านล่าง แล้วเพิ่มแถวลง D1

สร้าง salt/hash ด้วย Node.js:

```bash
node -e "const c=require('crypto');const s=c.randomBytes(16).toString('hex');const h=c.pbkdf2Sync('ใส่รหัสผ่านที่ต้องการ',s,210000,32,'sha256').toString('hex');console.log(s+':'+h)"
```

จากนั้นนำผลลัพธ์ไปใช้ใน SQL:

```sql
INSERT INTO admins (id,email,password_hash)
VALUES ('admin-main','อีเมลผู้ดูแล','salt:hash');
```

รัน SQL โดยแทนค่าจริง:

```bash
npx wrangler d1 execute ryuxp-db --remote --command "INSERT INTO admins (id,email,password_hash) VALUES ('admin-main','you@example.com','PASTE_SALT_HASH_HERE');"
```

อย่าใส่รหัสผ่านจริงใน Git หรือไฟล์ที่ deploy

## 3) Deploy Worker
```bash
npx wrangler deploy
```

เพิ่ม Custom Domain `api.ryuxp.online` ให้ Worker ใน Cloudflare Dashboard หรือใช้การตั้งค่า routes ตามบัญชีของคุณ

## 4) Deploy Admin
นำโฟลเดอร์ `admin` ไปสร้าง Vercel Project แยก แล้วผูกโดเมน `admin.ryuxp.online`

หน้า Admin เรียก API ที่ `https://api.ryuxp.online/api` อยู่แล้ว

## 5) เชื่อมหน้าเว็บสาธารณะ
ตัวอย่าง endpoint สำหรับดึงข้อมูลที่เผยแพร่แล้ว:
- `GET https://api.ryuxp.online/api/public/news`
- `GET https://api.ryuxp.online/api/public/projects`
- `GET https://api.ryuxp.online/api/public/downloads`
- `GET https://api.ryuxp.online/api/public/products`

ฟอร์มติดต่อสามารถส่ง:
```js
fetch("https://api.ryuxp.online/api/contact", {
  method: "POST",
  headers: {"Content-Type":"application/json"},
  body: JSON.stringify({name, email, subject, message})
});
```

## ข้อควรทราบด้านความปลอดภัย
- Session ใช้ cookie `HttpOnly`, `Secure`, `SameSite=Strict` และหมดอายุใน 8 ชั่วโมง
- รหัสผ่านเก็บเป็น PBKDF2-SHA256 พร้อม salt ไม่เก็บ plain text
- API จำกัด Origin ตาม `ADMIN_ORIGIN` และ `PUBLIC_ORIGIN`
- ก่อนใช้งานจริงควรเพิ่ม Cloudflare Turnstile หรือ rate limiting ที่หน้า login/contact, ตั้ง backup D1 และทดสอบ CORS/Custom Domain
- ใช้ HTTPS เท่านั้น และห้ามเผยแพร่ไฟล์ secret หรือข้อมูลลูกค้า
- โค้ดนี้เป็น starter implementation ควรทดสอบบน staging ก่อนเปิดใช้งานจริง
