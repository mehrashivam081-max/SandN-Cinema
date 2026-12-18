const express = require('express');
const http = require('http'); // 👈 NAYA: HTTP module for Socket
const { Server } = require('socket.io'); // 👈 NAYA: Socket.io
const mongoose = require('mongoose');
const cors = require('cors');
require('dotenv').config();
const axios = require('axios'); 
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const sharp = require('sharp'); // 🔥 NAYA: Auto-Watermark Engine
sharp.cache(false); // 🛑 RAM PROTECTOR: Sharp ko RAM hold karne se rokega (No Memory Leaks)
sharp.concurrency(1); // 🛑 RAM PROTECTOR: Server ko overload hone se bachayega
const { Storage } = require('megajs'); // ✅ NEW: Mega Cloud Import
const cron = require('node-cron'); // ✅ NEW: 72-Hour Timer Logic
const webpush = require('web-push'); // ✅ Web Push Notifications
const JWT_SECRET = process.env.JWT_SECRET || 'snevio_super_secret_key_2024';

// ✅ Added New Models Here
const { User, Studio, Admin, Booking, CollabRequest, PlatformSetting, Vacancy, SubscriptionPlan, AlbumSelection, UserSubscription, FaceDescriptor, QrSession, PushSubscription } = require('./models');

if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    webpush.setVapidDetails('mailto:support@snevio.com', process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
    console.log('🔔 Web Push VAPID configured');
}

// ✅ NEW: Service Model for App Services
const serviceSchema = new mongoose.Schema({
    title: String,
    startingPrice: Number,
    
    // ✅ NEW: Discount & Offers Logic
    discountPercentage: { type: Number, default: 0 }, 
    finalPrice: { type: Number }, 
    offerText: { type: String, default: '' }, 
    
    imageUrl: String,
    shortDescription: String,
    fullDescription: String,
    features: String,
    addedBy: String,
    createdAt: { type: Date, default: Date.now }
});
const Service = mongoose.models.Service || mongoose.model('Service', serviceSchema);

// ✅ NEW: Storage Configuration Model for Multiple Clouds
const storageConfigSchema = new mongoose.Schema({
    nickname: { type: String, required: true },
    provider: { type: String, enum: ['CLOUDINARY', 'AWS_S3', 'CLOUDFLARE_R2', 'CUSTOM', 'MEGA', 'STORJ', 'IMGBB'], required: true },
    isActive: { type: Boolean, default: false },
    maxLimitGB: { type: Number, default: 5 },
    usedStorageGB: { type: Number, default: 0 },
    credentials: { cloudName: String, apiKey: String, apiSecret: String, region: String, bucketName: String },
    createdAt: { type: Date, default: Date.now }
});
const StorageConfig = mongoose.models.StorageConfig || mongoose.model('StorageConfig', storageConfigSchema);

// ✅ NEW: Withdrawal Request Model for Studios
const withdrawalSchema = new mongoose.Schema({
    studioMobile: String,
    studioName: String,
    amount: Number,
    status: { type: String, default: 'Pending' }, // Pending, Approved, Rejected
    upiId: String,
    requestedAt: { type: Date, default: Date.now },
    processedAt: Date
});
const WithdrawalRequest = mongoose.models.WithdrawalRequest || mongoose.model('WithdrawalRequest', withdrawalSchema);

// 🔔 NEW: Notification Model
const notificationSchema = new mongoose.Schema({
    mobile: String,
    title: String,
    message: String,
    type: { type: String, default: 'INFO' }, // INFO, SUCCESS, WARNING
    isRead: { type: Boolean, default: false },
    createdAt: { type: Date, default: Date.now }
});
const Notification = mongoose.models.Notification || mongoose.model('Notification', notificationSchema);

// 🎁 NEW: Gift Card Model
const giftCardSchema = new mongoose.Schema({
    code: { type: String, unique: true, required: true },
    coins: { type: Number, required: true },
    isActive: { type: Boolean, default: true },
    usedBy: [{ type: String }], // Track which mobiles used it
    usageLimit: { type: Number, default: 1 }, // Total times it can be redeemed overall
    createdAt: { type: Date, default: Date.now }
});
const GiftCard = mongoose.models.GiftCard || mongoose.model('GiftCard', giftCardSchema);

// ✅ Setup Multer for MULTIPLE File Uploads
const multer = require('multer');
const uploadDir = path.join(__dirname, 'uploads');
try { fs.mkdirSync(uploadDir, { recursive: true }); } catch (e) { console.error('⚠️ uploads dir init failed:', e.message); }

const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        // Absolute path — immune to CWD differences on Render Linux
        cb(null, uploadDir);
    },
    filename: function (req, file, cb) {
        const safe = String(file.originalname || 'file').replace(/[^\w.\-]+/g, '_').slice(-80);
        cb(null, Date.now() + '-' + safe);
    }
});
const upload = multer({ storage: storage }); // 📂 FFmpeg और पुराने कोड के लिए (Disk)

// 🔥 NAYA: Stream Storage (RAM) सिर्फ Proxy Upload के लिए (No Disk Space Used)
const streamStorage = multer.memoryStorage();
const uploadStream = multer({ storage: streamStorage, limits: { fileSize: 500 * 1024 * 1024 } }); // 500MB Limit

const app = express();
const server = http.createServer(app); // 👈 NAYA: Wrap express app in HTTP Server

// 🚀 NAYA: Initialize Socket.io
const io = new Server(server, {
    cors: {
        origin: "*", // ✅ Allow frontend to connect
        methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"]
    }
});

// ⚡ Socket Connection Logic
io.on('connection', (socket) => {
    console.log('⚡ A user connected:', socket.id);

    // Jab user apna mobile number bhejega, hum use ek private "Room" me daal denge
    socket.on('join_user_room', (mobile) => {
        socket.join(mobile);
        console.log(`👤 User with mobile ${mobile} joined their private room.`);
    });

    socket.on('disconnect', () => {
        console.log('❌ User disconnected:', socket.id);
    });
});

// 🔥 NAYA: 'io' ko poore app me global bana diya taaki kisi bhi API me use kar sakein
app.set('io', io);

const PORT = process.env.PORT || 5000;
// NOTE: Database name vahi rehne do taaki purana data na khoye, bas Website URL update karo
const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/SandNCinemaDB';
// ✅ URL wahi purana rakhenge taaki links na tootein
const WEBSITE_URL = "https://snevio.com/"; // Google search wali link hata do

// 🔥 URL REWRITE MIDDLEWARE: Support both /api/... and /api/auth/... prefixes
app.use((req, res, next) => {
    // Skip rewrite for these specific endpoints (they exist at /api/ level)
    const skipRewrite = [
        '/api/face-scan',
        '/api/qr-session',
        '/api/push',
        '/api/save-to-my-folder',
        '/api/studio/',
        '/api/spark'
    ];
    
    const shouldSkip = skipRewrite.some(path => req.path.startsWith(path));
    
    if (!shouldSkip && req.path.startsWith('/api/') && !req.path.startsWith('/api/auth/')) {
        // Rewrite /api/endpoint to /api/auth/endpoint
        const newPath = req.path.replace('/api/', '/api/auth/');
        console.log(`🔄 URL Rewrite: ${req.path} → ${newPath}`);
        req.url = newPath;
    }
    
    next();
});

// 🔥 THE NUCLEAR CORS FIX (For 404 Preflight Errors)

// 1. कस्टम गेटकीपर: यह किसी भी Preflight (OPTIONS) रिक्वेस्ट को 404 नहीं होने देगा, सीधा 200 OK भेजेगा!
app.use((req, res, next) => {
    const allowedOrigins = [
        "http://localhost:5173",
        "http://localhost:3000",
        "http://localhost:5174",
        "http://127.0.0.1:5173",
        "http://127.0.0.1:5174",
        "https://mehrashivam081-max.github.io",
        "https://snevio.com",
        "https://www.snevio.com"
    ];
    
    const origin = req.headers.origin;
    if (allowedOrigins.includes(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
    } else {
        res.setHeader('Access-Control-Allow-Origin', '*'); 
    }
    
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
    res.setHeader('Access-Control-Allow-Credentials', 'true');

    // अगर रिक्वेस्ट OPTIONS (Preflight) है, तो उसे यहीं से 200 Success देकर वापस भेज दो
    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }
    next();
});

// 2. नार्मल CORS पैकेज (बैकअप के लिए) - Updated for React Native
app.use(cors({
    origin: function (origin, callback) {
        // Allow requests with no origin (like React Native apps, mobile apps, Postman, etc.)
        if (!origin) return callback(null, true);
        
        const allowedOrigins = [
            "http://localhost:5173",
            "http://localhost:3000",
            "http://localhost:5174",
            "http://127.0.0.1:5173",
            "http://127.0.0.1:5174",
            "https://mehrashivam081-max.github.io",
            "https://snevio.com",
            "https://www.snevio.com"
        ];
        
        if (allowedOrigins.indexOf(origin) !== -1) {
            callback(null, true);
        } else {
            // Allow all origins for mobile apps and other clients
            callback(null, true);
        }
    },
    credentials: true
}));


// 🔥 THE 413 ERROR FIX: Increased JSON Payload Limit to 50MB for heavy Album Saves
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true })); // ✅ REQUIRED FOR INSTAMOJO WEBHOOK
// ✅ Make 'uploads' folder publicly accessible
app.use('/uploads', express.static(uploadDir)); 

mongoose.connect(MONGO_URI)
    .then(() => console.log("✅ MongoDB Connected"))
    .catch(err => console.error("❌ DB Error:", err));

const sparkRoutes = require('./spark/sparkRoutes');
app.use('/api/spark', sparkRoutes);

// ==========================================
// 🚀 1. EMAIL API FUNCTION (Brevo)
// ==========================================
const sendBrevoEmail = async (toEmail, subject, htmlContent) => {
    const senderEmail = process.env.EMAIL_USER; 
    const brevoKey = process.env.BREVO_KEY;

    const data = {
        sender: { name: "Snevio", email: senderEmail },
        to: [{ email: toEmail }],
        subject: subject,
        htmlContent: htmlContent
    };

    const headers = {
        'accept': 'application/json',
        'api-key': brevoKey,
        'content-type': 'application/json'
    };

    return axios.post('https://api.brevo.com/v3/smtp/email', data, { headers });
};

// ==========================================
// 👑 SNEVIO BLACK & GOLD EMAIL TEMPLATE
// ==========================================
const renderSnevioEmail = ({ badge = 'SNEVIO', title = '', bodyHtml = '', ctaText = '', ctaUrl = '', footerNote = '' }) => `
<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#0B0B0E;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#0B0B0E;padding:28px 12px;">
<tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background-color:#121216;border:1px solid rgba(212,175,55,0.35);border-radius:16px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;">
    <tr><td align="center" style="padding:30px 32px 6px;">
        <div style="display:inline-block;border:1px solid rgba(212,175,55,0.55);border-radius:999px;padding:6px 20px;color:#D4AF37;font-size:11px;letter-spacing:3px;font-weight:bold;background-color:rgba(212,175,55,0.08);">${badge}</div>
    </td></tr>
    <tr><td align="center" style="padding:10px 32px 4px;color:#ffffff;font-size:24px;font-weight:bold;line-height:1.3;">${title}</td></tr>
    <tr><td style="padding:16px 36px 10px;color:#c9c9d1;font-size:15px;line-height:1.75;">${bodyHtml}</td></tr>
    ${ctaText && ctaUrl ? `<tr><td align="center" style="padding:16px 32px 30px;"><a href="${ctaUrl}" style="background:linear-gradient(135deg,#D4AF37,#b8912f);color:#0B0B0E;padding:13px 36px;border-radius:10px;text-decoration:none;font-weight:bold;font-size:15px;display:inline-block;box-shadow:0 4px 14px rgba(212,175,55,0.35);">${ctaText}</a></td></tr>` : '<tr><td style="padding:0 32px 24px;"></td></tr>'}
    <tr><td align="center" style="padding:16px 32px;border-top:1px solid rgba(212,175,55,0.2);color:#8a8a95;font-size:12px;line-height:1.7;">${footerNote ? footerNote + '<br/>' : ''}Powered by <span style="color:#D4AF37;font-weight:bold;">SNEVIO</span> • Black &amp; Gold VIP<br/>© ${new Date().getFullYear()} Snevio. All rights reserved.</td></tr>
</table>
</td></tr></table>
</body></html>`;

// Convenience wrapper: send a Black & Gold branded email
const snevioEmail = (toEmail, subject, opts) => sendBrevoEmail(toEmail, subject, renderSnevioEmail(opts));

// Gold-bordered monospace OTP box used inside email bodyHtml
const otpBoxHtml = (otp) => `
<div style="background-color:#0B0B0E;border:1px dashed rgba(212,175,55,0.6);border-radius:12px;padding:20px;margin:20px 0;text-align:center;">
    <span style="font-family:'Courier New',Courier,monospace;font-size:36px;letter-spacing:8px;color:#D4AF37;font-weight:bold;">${otp}</span>
</div>`;

// Small gold-accented detail box for email bodyHtml
const goldInfoBoxHtml = (innerHtml) => `
<div style="background-color:#0B0B0E;border:1px solid rgba(212,175,55,0.3);border-left:4px solid #D4AF37;border-radius:8px;padding:15px 18px;margin:18px 0;color:#e8e8ee;font-size:14px;line-height:1.7;">${innerHtml}</div>`;

// ==========================================
// 🎯 QR SESSION NOTIFY HELPER (In-App + Socket + Email)
// ==========================================
const notifyQrSessionUser = async (session, user, title, message) => {
    // 1. In-App Notification (MongoDB)
    try {
        await Notification.create({
            mobile: user.mobile,
            title,
            message,
            type: 'SUCCESS'
        });
    } catch (notifErr) {
        console.log(`❌ QR In-App Notification failed for ${user.mobile}:`, notifErr.message);
    }

    // 2. Socket.io real-time update to user's mobile room
    try {
        if (io) io.to(String(user.mobile)).emit('data_updated', { message: `${title} - ${session.title}` });
    } catch (socketErr) {
        console.log('❌ QR Socket emit failed:', socketErr.message);
    }

    // 3. Brevo Email (skip dummy accounts)
    if (user.email && !user.email.includes('dummy_')) {
        try {
            await snevioEmail(
                user.email,
                `✨ ${title} — ${session.title}`,
                {
                    badge: 'EVENT UPDATE',
                    title: title.replace(/^[^\p{L}\p{N}]+/u, '').trim() || 'Snevio Update',
                    bodyHtml: `
                        <p style="color:#e8e8ee;">Hello <strong style="color:#D4AF37;">${user.name || 'Guest'}</strong>,</p>
                        <p style="color:#c9c9d1;">${message}</p>
                        ${goldInfoBoxHtml(`<strong>Event:</strong> ${session.title}<br/><strong>Venue:</strong> ${session.venue || session.location || 'TBA'}`)}
                        <p style="color:#c9c9d1;">Open Snevio, scan your face, and view &amp; download your event photos — your memories deserve the VIP treatment.</p>`,
                    ctaText: '✨ Open Snevio & Claim Photos →',
                    ctaUrl: WEBSITE_URL,
                    footerNote: 'This is an automated event notification from Snevio.'
                }
            );
        } catch (emailErr) {
            console.log(`❌ QR Email failed for ${user.email}. It's okay, app won't crash.`);
        }
    }

    // 4. Web Push (if guest has subscribed)
    try {
        const pushSub = await PushSubscription.findOne({ mobile: user.mobile });
        if (pushSub && pushSub.subscription) {
            await webpush.sendNotification(pushSub.subscription, JSON.stringify({
                title,
                body: message,
                url: `/?qrSession=${session.sessionId}`
            }));
        }
    } catch (pushErr) {
        console.log(`❌ QR Web Push failed for ${user.mobile}:`, pushErr.message);
        if (pushErr.statusCode === 404 || pushErr.statusCode === 410) {
            try { await PushSubscription.deleteOne({ mobile: user.mobile }); } catch (e) {}
        }
    }
};

// ==========================================
// 🚀 2. NORMAL TEXT SMS API FUNCTION (Fast2SMS)
// ==========================================
const sendTextSMS = async (mobile, otp) => {
    const fast2smsKey = process.env.FAST2SMS_KEY;
    return axios.post('https://www.fast2sms.com/dev/bulkV2', 
        { 
            route: "dlt", 
            sender_id: "FSTSMS",
            message: "148386",
            variables_values: String(otp), 
            numbers: String(mobile) 
        },
        { headers: { "authorization": fast2smsKey, "Content-Type": "application/json" } }
    );
};

// ==========================================
// 🚀 3. WHATSAPP API FUNCTION (Fast2SMS)
// ==========================================
const sendWhatsAppMsg = async (mobile, otp) => {
    const fast2smsKey = process.env.FAST2SMS_KEY;
    return axios.post('https://www.fast2sms.com/dev/bulkV2', 
        { 
            route: "whatsapp", 
            message: "1", 
            variables_values: String(otp), 
            numbers: String(mobile) 
        },
        { headers: { "authorization": fast2smsKey, "Content-Type": "application/json" } }
    );
};

// ==========================================
// 🚀 4. NOTIFICATION LOGIC (CRASH-PROOF & PARALLEL)
// ==========================================
const sendUploadNotification = async (mobile, email, name) => {
    const customMessage = "999999"; 
    
    // 📩 TRY EMAIL FIRST (Crash Proof & With Professional Button)
    if (email && !email.includes('dummy_')) {
        try {
            await snevioEmail(
                email,
                "📸 New Event Media Uploaded — Snevio Cloud",
                {
                    badge: 'STUDIO CLOUD',
                    title: 'Your memories are securely stored',
                    bodyHtml: `
                        <p style="color:#e8e8ee;">Hello <strong style="color:#D4AF37;">${name}</strong>,</p>
                        <p style="color:#c9c9d1;">New event media has been successfully uploaded to your Snevio Cloud account and stored on our permanent Black &amp; Gold storage network.</p>
                        <p style="color:#c9c9d1;">Log in to your dashboard to view, organise, and share your memories — they are safe and never expire.</p>`,
                    ctaText: '🔐 Access Snevio Cloud →',
                    ctaUrl: WEBSITE_URL,
                    footerNote: 'Your files are backed up on permanent cloud storage.'
                }
            );
            console.log(`✅ Email Notification Sent to ${email}`);
        } catch (emailErr) {
            console.log(`❌ Email Notification Failed for ${email}. It's okay, app won't crash.`);
        }
    }

    // 📱 TRY WHATSAPP / SMS (Crash Proof)
    try {
        console.log(`Trying WhatsApp notification for ${mobile}...`);
        const waRes = await sendWhatsAppMsg(mobile, customMessage);
        
        if (waRes.data && waRes.data.return === true) {
            console.log("✅ WhatsApp Notification Sent");
        } else {
            throw new Error("WhatsApp API response was not successful.");
        }
    } catch (e1) {
        console.log(`❌ WhatsApp failed (${e1.message}), trying SMS for ${mobile}...`);
        
        try {
            const smsRes = await sendTextSMS(mobile, customMessage);
            if (smsRes.data && smsRes.data.return === true) {
                console.log("✅ SMS Notification Sent");
            } else {
                throw new Error("SMS API response was not successful.");
            }
        } catch (e2) {
            console.log(`❌ SMS also failed. App continues safely.`);
        }
    }
};

const otpStore = {}; 

// ✅ SMART CLEANER
const getCleanMobile = (inputRaw) => {
    if (!inputRaw) return "";
    let str = String(inputRaw).trim();
    if (str === "0000000000CODEIS*@OWNER*") return str; 
    
    if (str.includes('@')) {
        return str.toLowerCase(); 
    }

    str = str.replace(/\D/g, ''); 
    if (str.length > 10) {
        str = str.slice(-10); 
    }
    return str;
};

// ✅ UPGRADED SEARCH ACCOUNT
const findAccount = async (identifier, roleFilter = null) => {
    if (!identifier) return null;

    if (identifier === "0000000000CODEIS*@OWNER*") {
        let acc = await Admin.findOne().lean(); 
        if (acc) return { type: 'ADMIN', data: acc };
        return { type: 'ADMIN', data: { name: "Super Admin", mobile: identifier, role: "ADMIN", password: "shivam@9111" } };
    }

    const query = identifier.includes('@') ? { email: identifier } : { mobile: identifier };

    try {
        if (roleFilter === 'USER') {
            let acc = await User.findOne(query).lean();
            if (acc) return { type: 'USER', data: acc };
            return null;
        } 
        
        if (roleFilter === 'STUDIO') {
            let acc = await Studio.findOne(query).lean();
            if (acc) return { type: 'STUDIO', data: acc };
            return null;
        }

        if (roleFilter === 'ADMIN' || roleFilter === 'CODE') {
            let acc = await Admin.findOne(query).lean();
            if (acc) return { type: 'ADMIN', data: acc };
            return null;
        }

        let acc = await User.findOne(query).lean();
        if (acc) return { type: 'USER', data: acc };
        
        acc = await Studio.findOne(query).lean();
        if (acc) return { type: 'STUDIO', data: acc };
        
        acc = await Admin.findOne(query).lean();
        if (acc) return { type: 'ADMIN', data: acc };
    } catch(e) {
        console.error("DB Cast Error Prevented: ", e.message);
    }
    
    return null;
};

// --- ROUTES ---

// 1. Check & Send OTP (Login)
app.post('/api/auth/check-send-otp', async (req, res) => {
    const identifier = getCleanMobile(req.body.mobile); 
    const { sendVia, roleFilter } = req.body; 
    
    try {
        let targetMobile = identifier;
        let targetEmail = null;

        if (identifier === "0000000000CODEIS*@OWNER*") {
            const adminAcc = await Admin.findOne(); 
            if (!adminAcc) {
                targetMobile = process.env.ADMIN_MOBILE || "9999999999"; 
                targetEmail = process.env.ADMIN_EMAIL || process.env.EMAIL_USER;
            } else {
                targetMobile = adminAcc.mobile;
                targetEmail = adminAcc.email || process.env.ADMIN_EMAIL || process.env.EMAIL_USER;
            }
        } else {
            const account = await findAccount(identifier, roleFilter);
            if (!account) return res.json({ success: false, message: "Account is not registered. Please sign up." });
            
            targetMobile = account.data.mobile;
            targetEmail = account.data.email;
        }

        // 🔥 NEW: VIP/Premium Gatekeeper Logic
        const account = await findAccount(identifier, roleFilter);
        const isPremium = account && account.data && account.data.isPremium === true; 

        if ((sendVia === 'mobile' || sendVia === 'whatsapp') && !isPremium) {
            return res.json({ 
                success: false, 
                message: "SMS/WhatsApp OTP is for Premium Members only. Please choose Email." 
            });
        }
        // 🔥 Gatekeeper Ends

        const randomOTP = Math.floor(100000 + Math.random() * 900000).toString();
        otpStore[identifier] = randomOTP; 
        console.log(`🔐 Generated OTP for ${identifier}: ${randomOTP}`);

        if (sendVia === 'email') {
            if (!targetEmail || targetEmail.includes('dummy_')) {
                return res.json({ success: false, message: "Email ID is not attached to this account. Please select SMS or WhatsApp to get OTP." });
            }
            try {
                await snevioEmail(
                    targetEmail,
                    "🔐 Your Snevio Login OTP",
                    {
                        badge: 'SECURITY VERIFICATION',
                        title: 'Verify it\u2019s you',
                        bodyHtml: `
                            <p style="color:#e8e8ee;">Hello,</p>
                            <p style="color:#c9c9d1;">Use the one-time password below to sign in to your Snevio account:</p>
                            ${otpBoxHtml(randomOTP)}
                            <p style="color:#8a8a95;font-size:13px;">This code is valid for a limited time only. Never share it with anyone — Snevio staff will never ask for it.</p>`,
                        ctaText: 'Open Snevio →',
                        ctaUrl: WEBSITE_URL,
                        footerNote: 'If you did not request this OTP, you can safely ignore this email.'
                    }
                );
                return res.json({ success: true, message: "OTP Sent successfully via Email!" });
            } catch (emailErr) { 
    console.error("Brevo Email Error:", emailErr.response ? emailErr.response.data : emailErr.message);
    return res.json({ success: false, message: "Email Failed. Try SMS/WhatsApp." });
}
        } 
        else if (sendVia === 'whatsapp') {
            try {
                const waResponse = await sendWhatsAppMsg(targetMobile, randomOTP);
                if (waResponse.data && waResponse.data.return === true) {
                    return res.json({ success: true, message: "OTP Sent successfully via WhatsApp!" });
                } else {
                    return res.json({ success: false, message: "WhatsApp service is currently unavailable. Please try using Email ✉️." });
                }
            } catch (wsErr) { 
                return res.json({ success: false, message: "WhatsApp service is currently unavailable. Please try using Email ✉️." });
            }
        } 
        else {
            try {
                const smsResponse = await sendTextSMS(targetMobile, randomOTP);
                if (smsResponse.data && smsResponse.data.return === true) {
                    return res.json({ success: true, message: "OTP Sent successfully via SMS!" });
                } else {
                    return res.json({ success: false, message: "SMS service is currently unavailable. Please try using Email ✉️." });
                }
            } catch (smsErr) { 
                return res.json({ success: false, message: "SMS service is currently unavailable. Please try using Email ✉️." });
            }
        }
    } catch (e) { 
        console.error("Server Error:", e);
        res.status(500).json({ error: "Server Error", details: e.message }); 
    }
});

// 2. Send OTP for SIGNUP 
app.post('/api/auth/send-signup-otp', async (req, res) => {
    const mobile = getCleanMobile(req.body.mobile); 
    const { email, sendVia } = req.body; 
    try {
        const exists = await findAccount(mobile); 
        if (exists) return res.json({ success: false, message: "Mobile already registered!" });

        const randomOTP = Math.floor(100000 + Math.random() * 900000).toString();
        otpStore[`signup_${mobile}`] = randomOTP; 

        if (sendVia === 'email' && email) {
            try {
                await snevioEmail(
                    email,
                    "✨ Verify Your Snevio Registration",
                    {
                        badge: 'WELCOME TO SNEVIO',
                        title: 'One step away from the VIP experience',
                        bodyHtml: `
                            <p style="color:#e8e8ee;">Welcome aboard! Enter the verification code below to create your Snevio account:</p>
                            ${otpBoxHtml(randomOTP)}
                            <p style="color:#8a8a95;font-size:13px;">This code is valid for a limited time. If you didn\u2019t sign up, simply ignore this email.</p>`,
                        ctaText: 'Go to Snevio →',
                        ctaUrl: WEBSITE_URL,
                        footerNote: 'Your account unlocks Face Scan, event photos & premium media.'
                    }
                );
                return res.json({ success: true, message: "OTP Sent to your Email." });
            } catch (emailErr) { 
                return res.json({ success: false, message: "Email Error. Try SMS." });
            }
        } 
        else if (sendVia === 'whatsapp') {
            try {
                const waResponse = await sendWhatsAppMsg(mobile, randomOTP);
                if (waResponse.data && waResponse.data.return === true) {
                    return res.json({ success: true, message: "OTP Sent via WhatsApp." });
                } else {
                    return res.json({ success: false, message: "WhatsApp service is currently unavailable. Please try using Email ✉️." });
                }
            } catch (wsErr) { 
                return res.json({ success: false, message: "WhatsApp service is currently unavailable. Please try using Email ✉️." });
            }
        } 
        else {
            try {
                const smsResponse = await sendTextSMS(mobile, randomOTP);
                if (smsResponse.data && smsResponse.data.return === true) {
                    return res.json({ success: true, message: "OTP Sent via Text SMS." });
                } else {
                    return res.json({ success: false, message: "SMS service is currently unavailable. Please try using Email ✉️." });
                }
            } catch (smsErr) { 
                return res.json({ success: false, message: "SMS service is currently unavailable. Please try using Email ✉️." });
            }
        }
    } catch (e) { res.status(500).json({ error: "Failed to send Signup OTP" }); }
});

// 3. Signup with OTP Verification 
app.post('/api/auth/signup', async (req, res) => {
    const mobile = getCleanMobile(req.body.mobile); 
    // 👇 referralCode naya add kiya hai
    const { type, otp, name, studioName, password, email, location, referralCode, ...otherData } = req.body;

    if (otpStore[`signup_${mobile}`] !== otp) {
        return res.json({ success: false, message: "Invalid Verification OTP! Registration Failed." });
    }

    try {
        const exists = await findAccount(mobile);
        if (exists) return res.json({ success: false, message: "Mobile already registered" });

        // 🚀 REFERRAL & WALLET LOGIC STARTS HERE
        let initialWallet = { coins: 0, history: [], currentStreak: 0 };
        let appliedReferrer = null;

        // Har naye user ke liye ek unique Code banao (e.g. AMIT5492)
        const baseName = (name || studioName || "SNVO").substring(0, 4).toUpperCase().replace(/[^A-Z]/g, 'X');
        const myReferralCode = `${baseName}${Math.floor(1000 + Math.random() * 9000)}`;

        // Agar user ne signup karte waqt kisi aur ka code dala hai
        if (referralCode && referralCode.trim() !== '') {
            let referrer = await User.findOne({ referralCode: referralCode.toUpperCase() });
            let referrerType = 'USER';
            if (!referrer) {
                referrer = await Studio.findOne({ referralCode: referralCode.toUpperCase() });
                referrerType = 'STUDIO';
            }

            if (referrer) {
                appliedReferrer = referrer.mobile;
                
                // 🎁 Naye user ko 20 Coins Welcome Bonus do
                initialWallet.coins = 20;
                initialWallet.history.push({
                    action: `Welcome Bonus! Referred by ${referrer.name || referrer.studioName}`,
                    amount: `+20 Coins`,
                    date: new Date().toLocaleDateString('en-IN', {timeZone: 'Asia/Kolkata'}),
                    type: "credit"
                });

                // 💰 Purane user (Referrer) ko 50 Coins Commission do
                let referrerWallet = referrer.wallet || { coins: 0, history: [], currentStreak: 0 };
                referrerWallet.coins += 50;
                referrerWallet.history.unshift({
                    action: `Referral Bonus! ${name || studioName} joined using your code.`,
                    amount: `+50 Coins`,
                    date: new Date().toLocaleDateString('en-IN', {timeZone: 'Asia/Kolkata'}),
                    type: "credit"
                });

                if (referrerType === 'USER') await User.updateOne({ _id: referrer._id }, { $set: { wallet: referrerWallet } }, { strict: false });
                else await Studio.updateOne({ _id: referrer._id }, { $set: { wallet: referrerWallet } }, { strict: false });
            }
        }
        // 🚀 REFERRAL LOGIC ENDS HERE

        if (type === 'studio') {
            await Studio.create({
                mobile, password, email, role: 'STUDIO', ownerName: name, studioName,
                isAdhaarVerified: false, 
                isAccountApproved: false, 
                location, 
                referralCode: myReferralCode, // 👈 Saved to DB
                referredBy: appliedReferrer,  // 👈 Saved to DB
                wallet: initialWallet,        // 👈 Saved to DB
                ...otherData
            });
        } else {
            await User.create({
                mobile, password, email, role: 'USER', name: name, location, 
                referralCode: myReferralCode, // 👈 Saved to DB
                referredBy: appliedReferrer,  // 👈 Saved to DB
                wallet: initialWallet,        // 👈 Saved to DB
                ...otherData
            });
        }
        
        delete otpStore[`signup_${mobile}`]; 

        // ⚡ SOCKET FIRE: Admin ko batao naya account bana hai!
        const io = req.app.get('io');
        if (io) io.to('admin_room').emit('data_updated', { message: 'New user/studio registered!' });

        res.json({ success: true, message: appliedReferrer ? "Signup successful with Bonus!" : "Signup successful!" });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

// 4. Verify OTP (For Login)
app.post('/api/auth/verify-otp', async (req, res) => {
    const identifier = getCleanMobile(req.body.mobile); 
    const { otp, roleFilter } = req.body;
    
    if(identifier === "0000000000CODEIS*@OWNER*" && otpStore[identifier] === otp) {
        delete otpStore[identifier];
        return res.json({ success: true, isNewUser: false });
    }

    if (otpStore[identifier] === otp) { 
        delete otpStore[identifier]; 
        
        const account = await findAccount(identifier, roleFilter);
        let isNewUser = false;
        
        if (account) {
            if (!account.data.password || account.data.password.trim() === "" || account.data.password === "temp123") {
                isNewUser = true;
            }
            res.json({ success: true, isNewUser });
        } else {
             res.json({ success: false, message: "Account not found for this role." });
        }
    } else {
        res.json({ success: false, message: "Invalid OTP" });
    }
});

// 5. Create Password (FOR MANUAL REGISTRATIONS)
app.post('/api/auth/create-password', async (req, res) => {
    const identifier = getCleanMobile(req.body.mobile); 
    const { password, email, roleFilter, referralCode } = req.body; // 👈 NAYA: referralCode receive kiya
    try {
        const query = identifier.includes('@') ? { email: identifier } : { mobile: identifier };
        let account = await findAccount(identifier, roleFilter);

        if (account && account.data) {
            const updateFields = { password };
            if (email) updateFields.email = email;

            // 🚀 REFERRAL & WALLET LOGIC FOR FIRST TIME SETUP
            let myWallet = account.data.wallet || { coins: 0, history: [], currentStreak: 0 };
            
            // Agar account ka referral code pehle se generate nahi hua hai (Kyunki admin ne add kiya tha)
            if (!account.data.referralCode) {
                const baseName = (account.data.name || account.data.ownerName || "SNVO").substring(0, 4).toUpperCase().replace(/[^A-Z]/g, 'X');
                updateFields.referralCode = `${baseName}${Math.floor(1000 + Math.random() * 9000)}`;
            }

            // Check if user entered a referral code AND hasn't been referred before
            if (referralCode && referralCode.trim() !== '' && !account.data.referredBy) {
                let referrer = await User.findOne({ referralCode: referralCode.toUpperCase() });
                let referrerType = 'USER';
                if (!referrer) {
                    referrer = await Studio.findOne({ referralCode: referralCode.toUpperCase() });
                    referrerType = 'STUDIO';
                }

                if (referrer && referrer.mobile !== account.data.mobile) { // Khud ko refer na kar le
                    updateFields.referredBy = referrer.mobile;
                    
                    // 🎁 Give new user 20 Coins
                    myWallet.coins += 20;
                    myWallet.history.push({
                        action: `Welcome Bonus! Referred by ${referrer.name || referrer.studioName}`,
                        amount: `+20 Coins`,
                        date: new Date().toLocaleDateString('en-IN', {timeZone: 'Asia/Kolkata'}),
                        type: "credit"
                    });

                    // 💰 Give referrer 50 Coins
                    let referrerWallet = referrer.wallet || { coins: 0, history: [], currentStreak: 0 };
                    referrerWallet.coins += 50;
                    referrerWallet.history.unshift({
                        action: `Referral Bonus! ${account.data.name || account.data.ownerName || 'A user'} joined using your code.`,
                        amount: `+50 Coins`,
                        date: new Date().toLocaleDateString('en-IN', {timeZone: 'Asia/Kolkata'}),
                        type: "credit"
                    });

                    if (referrerType === 'USER') await User.updateOne({ _id: referrer._id }, { $set: { wallet: referrerWallet } }, { strict: false });
                    else await Studio.updateOne({ _id: referrer._id }, { $set: { wallet: referrerWallet } }, { strict: false });
                }
            }

            updateFields.wallet = myWallet; // Save wallet state
            
            if (account.type === 'USER') {
                await User.updateOne(query, { $set: updateFields }, { strict: false });
            } else if (account.type === 'STUDIO') {
                await Studio.updateOne(query, { $set: updateFields }, { strict: false });
            }

            // Get fresh data to return to client
            const freshAccount = await findAccount(identifier, roleFilter);
            
            // 🔒 GENERATE NEW SECURE TOKEN
            const userObj = { name: freshAccount.data.name || freshAccount.data.ownerName, mobile: freshAccount.data.mobile, role: freshAccount.type };
            const token = generateToken(userObj);
            
            res.json({ 
                success: true, 
                token: token, // 👈 Send token back
                user: freshAccount.data
            });
        } else {
            res.json({ success: false, message: "Account not found in this section" });
        }
    } catch (e) { res.status(500).json({ success: false, message: "Update Failed" }); }
});

// ==========================================
// 🔒 SECURE LOGIN & SESSION ROUTES (JWT)
// ==========================================

// Helper Function to Generate JWT
const generateToken = (userData) => {
    return jwt.sign(
        { mobile: userData.mobile, role: userData.role }, 
        JWT_SECRET, 
        { expiresIn: '7d' } // Token expires in 7 days
    );
};

// ==========================================
// 🔒 THE DIGITAL BOUNCER (JWT MIDDLEWARE)
// ==========================================
const authenticateToken = (req, res, next) => {
    // 1. Get the token from headers
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1]; // Format: "Bearer <token>"

    // 2. If no token, kick them out!
    if (!token) {
        return res.json({ success: false, message: "Access Denied: 🛑 No Security Token Found!" });
    }

    // ✅ FIX: Let the Admin Bypass Token pass through the security guard
    if (token === 'super_admin_bypass_token_999') {
        req.user = { mobile: "0000000000CODEIS*@OWNER*", role: "ADMIN" };
        return next();
    }

    // 3. Verify the regular token is real and not tampered with
    jwt.verify(token, JWT_SECRET, (err, decodedUser) => {
        if (err) {
            return res.json({ success: false, message: "Access Denied: 🛑 Invalid or Expired Token!" });
        }
        
        // 4. Token is real! Attach user data to request and let them in
        req.user = decodedUser; 
        next(); // Go to the actual route
    });
};

// 6. Login via OTP
app.post('/api/auth/login-otp', async (req, res) => {
    const identifier = getCleanMobile(req.body.mobile); 
    const { otp, roleFilter } = req.body;
    
    if(identifier === "0000000000CODEIS*@OWNER*" && otpStore[identifier] === otp) {
        delete otpStore[identifier];
        const userObj = { name: "Owner", mobile: identifier, role: "ADMIN" };
        const token = generateToken(userObj);
        return res.json({ success: true, token, user: userObj });
    }

    if (otpStore[identifier] === otp) { 
        delete otpStore[identifier];
        const account = await findAccount(identifier, roleFilter); 
        if(account) {
            // 🛑 THE BOUNCER: Check if Studio is approved
            if (account.type === 'STUDIO' && account.data.isAccountApproved === false) {
                return res.json({ success: false, message: "⏳ Application under review. You will receive an email once Admin approves your account." });
            }

            const userObj = { name: account.data.name || account.data.ownerName, mobile: account.data.mobile, role: account.type };
            const token = generateToken(userObj);
            res.json({ success: true, token, user: userObj });
        } else {
            res.json({ success: false, message: "Account not found" });
        }
    } else {
        res.json({ success: false, message: "Invalid OTP" });
    }
});

// 7. Password Login
app.post('/api/auth/login', async (req, res) => {
    const identifier = getCleanMobile(req.body.mobile); 
    const { password, roleFilter } = req.body;
    try {
        const account = await findAccount(identifier, roleFilter); 
        if (account && account.data.password === password) {
            
            // 🛑 THE BOUNCER: Check if Studio is approved
            if (account.type === 'STUDIO' && account.data.isAccountApproved === false) {
                return res.json({ success: false, message: "⏳ Application under review. You will receive an email once Admin approves your account." });
            }

            const userObj = { 
                name: account.data.name || account.data.ownerName, 
                mobile: account.data.mobile, 
                role: account.type, 
                email: account.data.email, 
                isFeedApproved: account.data.isFeedApproved 
            };
            const token = generateToken(userObj);
            res.json({ success: true, token, user: userObj });
        } else {
            res.json({ success: false, message: "Invalid Password or Role" });
        }
    } catch (e) { res.status(500).json({ success: false, message: "Login Error" }); }
});

// 🔒 NEW: Verify Session (Anti-Hack Route)
app.post('/api/auth/verify-session', (req, res) => {
    const { token, roleExpected } = req.body;
    
    if (!token) return res.json({ success: false, message: "No token provided" });

    jwt.verify(token, JWT_SECRET, (err, decoded) => {
        if (err) return res.json({ success: false, message: "Invalid or Expired Session" });
        
        // Extra Security: Check if hacker changed role in local storage
        if (roleExpected && decoded.role !== roleExpected) {
            return res.json({ success: false, message: "Role mismatch detected!" });
        }
        
        res.json({ success: true, valid: true, user: decoded });
    });
});

// 🔒 NEW: Live User Status Fetcher (For Auto-Refresh System)
app.get('/api/auth/get-user-status', authenticateToken, async (req, res) => {
    try {
        const account = await findAccount(req.user.mobile, req.user.role);
        
        if (account && account.data) {
            // 🔥 THE NUCLEAR FIX: Always force inject the role so the frontend never gets confused!
            account.data.role = account.type; 
            
            res.json({ success: true, user: account.data });
        } else {
            res.status(404).json({ success: false, message: "Account not found" });
        }
    } catch (e) {
        console.error("Get User Status Error:", e);
        res.status(500).json({ success: false, message: "Server Error" });
    }
});

// ==============================================================
// ✅ 8. UPLOAD LOGIC (MULTER - LOCAL) WITH SUBFOLDERS
// ==============================================================
app.post('/api/auth/admin-add-user', upload.array('mediaFiles', 500), async (req, res) => {
    const mobile = getCleanMobile(req.body.mobile); 
    let { type, name, location, addedBy, folderName, subFolderName, expiryDays, downloadLimit, email, imageCost, videoCost, unlockValidity } = req.body; 
    const files = req.files; 

    if (folderName === 'undefined' || folderName === 'null') folderName = '';
    if (name === 'undefined' || name === 'null') name = 'Client';
    if (type === 'undefined' || type === 'null') type = 'USER';
    if (email === 'undefined' || email === 'null') email = '';

    const finalFolderName = (folderName && folderName.trim() !== '') ? folderName.trim() : 'Snevio Photography';
    
    const iCost = (imageCost && parseInt(imageCost) >= 0) ? parseInt(imageCost) : 5;
    const vCost = (videoCost && parseInt(videoCost) >= 0) ? parseInt(videoCost) : 10;

    try {
        const existingAccount = await findAccount(mobile); 
        const filePaths = files && files.length > 0 ? files.map(f => f.path) : [];

        let expiryDate = null;
        if (expiryDays && parseInt(expiryDays) > 0) {
            expiryDate = new Date();
            expiryDate.setDate(expiryDate.getDate() + parseInt(expiryDays));
        }
        const dLimit = (downloadLimit && parseInt(downloadLimit) > 0) ? parseInt(downloadLimit) : 0; 

        if (existingAccount) {
            let currentData = [];
            if (existingAccount.data.uploadedData) {
                if (Array.isArray(existingAccount.data.uploadedData)) {
                    currentData = existingAccount.data.uploadedData;
                } else if (typeof existingAccount.data.uploadedData === 'object' && existingAccount.data.uploadedData !== null) {
                    currentData = Object.values(existingAccount.data.uploadedData);
                } else if (typeof existingAccount.data.uploadedData === 'string') {
                    currentData = [existingAccount.data.uploadedData];
                }
            }
            
            if (currentData.length > 0 && typeof currentData[0] === 'string') {
                currentData = [{ folderName: 'Legacy Uploads', files: currentData, isDefault: false }];
            }
            currentData = currentData.filter(item => typeof item === 'object' && item !== null);

            let folderIndex = currentData.findIndex(f => f.folderName === finalFolderName);
            
            if (folderIndex > -1) {
                if (subFolderName) {
                    if (!currentData[folderIndex].subFolders) currentData[folderIndex].subFolders = [];
                    let subIndex = currentData[folderIndex].subFolders.findIndex(sf => sf.name === subFolderName);
                    if (subIndex > -1) {
                        currentData[folderIndex].subFolders[subIndex].files = [...(currentData[folderIndex].subFolders[subIndex].files || []), ...filePaths];
                    } else {
                        currentData[folderIndex].subFolders.push({ name: subFolderName, files: filePaths });
                    }
                } else {
                    currentData[folderIndex].files = [...(currentData[folderIndex].files || []), ...filePaths];
                }

                currentData[folderIndex].expiryDate = expiryDate;
                currentData[folderIndex].downloadLimit = dLimit;
                currentData[folderIndex].imageCost = iCost;
                currentData[folderIndex].videoCost = vCost;
                if (unlockValidity) currentData[folderIndex].unlockValidity = unlockValidity;

            } else {
                const newFolder = {
                folderName: finalFolderName,
                files: subFolderName ? [] : filePaths,
                subFolders: subFolderName ? [{ name: subFolderName, files: filePaths }] : [],
                isDefault: finalFolderName === 'Snevio Photography',
                expiryDate: expiryDate,
                downloadLimit: dLimit,
                downloadCount: 0,
                imageCost: iCost,
                videoCost: vCost,
                unlockValidity: finalFolderName === 'Snevio Photography' ? '24 Hours' : (unlockValidity || '24 Hours')
            };
                currentData.push(newFolder);
            }

            const hasDummyEmail = !existingAccount.data.email || existingAccount.data.email.includes('dummy_');
            const targetEmail = (email && email.trim() !== '') ? email : existingAccount.data.email;
            
            let updateQuery = { $set: { uploadedData: currentData } };
            if (email && email.trim() !== '' && hasDummyEmail) {
                updateQuery.$set.email = email;
            }

            if (existingAccount.type === 'STUDIO') {
                await Studio.updateOne({ mobile }, updateQuery, { strict: false });
            } else {
                await User.updateOne({ mobile }, updateQuery, { strict: false });
            }

            sendUploadNotification(mobile, targetEmail, existingAccount.data.name || existingAccount.data.ownerName || name);
            return res.json({ success: true, message: `Data appended to '${finalFolderName}' successfully!` });
        }

        const targetEmail = (email && email.trim() !== '') ? email : `dummy_${mobile}@snevio.com`;
        
        const folderStructure = [{
            folderName: finalFolderName,
            files: subFolderName ? [] : filePaths,
            subFolders: subFolderName ? [{ name: subFolderName, files: filePaths }] : [],
            isDefault: finalFolderName === 'Snevio Photography',
            expiryDate: expiryDate,
            downloadLimit: dLimit,
            downloadCount: 0,
            imageCost: iCost,
            videoCost: vCost,
            unlockValidity: unlockValidity || '24 Hours'
        }];

        const newUser = {
            mobile,
            password: "temp123", 
            email: targetEmail, 
            role: type,
            location: location || "",
            addedBy: addedBy || "ADMIN", 
            uploadedData: folderStructure 
        };

        if (type === 'STUDIO') {
            await Studio.create({ ...newUser, ownerName: name, studioName: name, isAdhaarVerified: false, adhaarNumber: "Pending" });
        } else {
            await User.create({ ...newUser, name: name });
        }

        sendUploadNotification(mobile, targetEmail, name);
        res.json({ success: true, message: `Registration successful, data saved to '${finalFolderName}'!` });
    } catch (e) {
        console.error("DB Insert Error:", e.message);
        res.status(500).json({ success: false, message: "Database Error: " + e.message });
    }
});


// 🚦 UPDATE SMART CLOUD ROUTING RULES (FREE VS PAID)
app.post('/api/auth/update-cloud-routing', authenticateToken, async (req, res) => {
    try {
        if(req.user.role !== 'ADMIN' && req.user.role !== 'OWNER') return res.json({success: false, message: "Unauthorized"});
        
        // 🔥 THE FIX: { strict: false } ensures MongoDB saves the object even if schema doesn't perfectly match!
        await PlatformSetting.updateOne(
            { settingId: 'GLOBAL' }, 
            { $set: { cloudRouting: req.body } }, 
            { upsert: true, strict: false } 
        );
        res.json({ success: true, message: "✅ Smart Cloud Routing Rules Saved Permanently!" });
    } catch (e) { 
        res.status(500).json({ success: false, message: e.message }); 
    }
});

// 🧠 SMART STORAGE AUTO-ROUTER LOGIC (Admin Priority & Project Aware)
// 🔥 EMERGENCY AWS S3 FALLBACK: used ONLY when no StorageConfig exists at all,
// or when the Admin-selected cloud throws at upload time. Never overrides admin routing.
const getEmergencyS3Cloud = async () => {
    const accessKeyId = process.env.AWS_ACCESS_KEY_ID;
    const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY;
    if (!accessKeyId || !secretAccessKey) return null;
    try {
        let bucketName = process.env.AWS_S3_BUCKET || null;
        let region = process.env.AWS_REGION || 'us-east-1';
        if (!bucketName) {
            const existing = await StorageConfig.findOne({ provider: { $in: ['AWS_S3', 'CLOUDFLARE_R2', 'STORJ'] } }).sort({ createdAt: -1 });
            if (existing && existing.credentials && existing.credentials.bucketName) {
                bucketName = existing.credentials.bucketName;
                region = existing.credentials.region || region;
            }
        }
        if (!bucketName) return null;
        // Lightweight cloud-like object — .save() is a no-op so usage counters stay untouched
        return {
            provider: 'AWS_S3',
            nickname: 'AWS S3 Emergency Fallback',
            credentials: { apiKey: accessKeyId, apiSecret: secretAccessKey, region, bucketName },
            usedStorageGB: 0,
            maxLimitGB: 1000,
            save: async () => {}
        };
    } catch (e) {
        console.error('getEmergencyS3Cloud failed:', e.message);
        return null;
    }
};

// 🛡️ S3 ACL GUARD: buckets set to "Bucket owner enforced" reject ACL:'public-read'
// with AccessControlListNotSupported. s3UploadSmart retries once WITHOUT the ACL
// (works for AWS S3, Cloudflare R2 and Storj — none require canned ACLs).
const isAclNotSupported = (err) => /AccessControlListNotSupported|does not allow ACLs|ACLs? (are|is) not allowed/i.test(`${err?.code || ''} ${err?.message || ''}`);
const s3UploadSmart = async (s3, params) => {
    try {
        return await s3.upload({ ...params, ACL: 'public-read' }).promise();
    } catch (e) {
        if (!isAclNotSupported(e)) throw e;
        console.warn('⚠️ S3 bucket rejects canned ACLs (Bucket owner enforced) — retrying upload without ACL.');
        const { ACL, ...rest } = params;
        return await s3.upload(rest).promise();
    }
};
// Presigned PUT URLs can't "retry" — probe bucket ownership once and omit ACL
// only when the bucket enforces BucketOwnerEnforced. Probe failure → keep ACL
// (preserves legacy behavior for providers like R2/Storj).
const bucketEnforcesOwnership = async (s3, bucket) => {
    try {
        const r = await s3.getBucketOwnershipControls({ Bucket: bucket }).promise();
        return r?.OwnershipControls?.Rules?.[0]?.ObjectOwnership === 'BucketOwnerEnforced';
    } catch { return false; }
};

// Throttled admin alert (max once per hour) when the S3 fallback kicks in
let lastCloudFallbackAlertAt = 0;
const alertAdminCloudFallback = async (reason, failedCloudName) => {
    const now = Date.now();
    if (now - lastCloudFallbackAlertAt < 60 * 60 * 1000) return;
    lastCloudFallbackAlertAt = now;
    try {
        const adminEmail = process.env.ADMIN_EMAIL || process.env.EMAIL_USER;
        if (!adminEmail) return;
        await snevioEmail(adminEmail, '⚠️ Storage Fallback Activated — AWS S3', {
            badge: 'STORAGE ALERT',
            title: 'Emergency S3 fallback in use',
            bodyHtml: `
                <p style="color:#e8e8ee;">An upload could not be stored on the configured cloud and was automatically routed to the <strong style="color:#D4AF37;">AWS S3 emergency fallback</strong>.</p>
                ${goldInfoBoxHtml(`
                    <strong>Failed Cloud:</strong> ${failedCloudName || 'Unknown'}<br/>
                    <strong>Reason:</strong> ${String(reason || 'Unknown error').slice(0, 300)}<br/>
                    <strong>Fallback:</strong> AWS S3 (${process.env.AWS_S3_BUCKET || 'bucket from existing S3 config'})
                `)}
                <p style="color:#c9c9d1;">Please check your StorageConfig settings in the Super Admin dashboard — this alert is throttled to once per hour.</p>`,
            ctaText: '🛠️ Open Admin Dashboard →',
            ctaUrl: WEBSITE_URL,
            footerNote: 'Automated storage alert from Snevio backend.'
        });
    } catch (e) {
        console.log('Cloud fallback admin alert failed:', e.message);
    }
};

// 👑 SUBSCRIPTION HELPERS (models.js fields: activePlan{type,validUntil}, isPremium, storagePlan, planExpiryDate)
const hasActiveSubscriptionPlan = (plan) => !!(plan && (plan.type === 'VIP' || plan.type === 'PREMIUM') && plan.validUntil && new Date(plan.validUntil) > new Date());
const isUserSubscribed = (doc) => !!doc && (doc.isPremium === true || hasActiveSubscriptionPlan(doc.activePlan));
const isStudioSubscribed = (doc) => !!doc && (
    hasActiveSubscriptionPlan(doc.activePlan) ||
    (doc.storagePlan && doc.storagePlan !== 'FREE' && (!doc.planExpiryDate || new Date(doc.planExpiryDate) > new Date()))
);

// Flexible id → Mongo query (mobile number or email login)
const accountQueryById = (id) => {
    const raw = String(id || '');
    const clean = getCleanMobile(raw);
    return raw.includes('@')
        ? { email: clean.toLowerCase() }
        : { mobile: { $in: Array.from(new Set([raw, clean].filter(Boolean))) } };
};

// 🚨 S3 FALLBACK GATE: auto AWS S3 fallback is reserved for Admins and
// Subscribed (Paid) Studios & Users only — free tier gets a clean error instead.
const canUseS3Fallback = async (role, id) => {
    try {
        if (role === 'ADMIN' || role === 'OWNER') return true;
        if (!id) return false;
        if (role === 'STUDIO') {
            const s = await Studio.findOne(accountQueryById(id)).select('activePlan storagePlan planExpiryDate').lean();
            return isStudioSubscribed(s);
        }
        if (role === 'USER') {
            const u = await User.findOne(accountQueryById(id)).select('activePlan isPremium').lean();
            return isUserSubscribed(u);
        }
    } catch (e) {
        console.log('S3 fallback gate check failed:', e.message);
    }
    return false;
};

// 🛡️ PROTECTED MEDIA URLS: URLs that must NEVER be deleted from cloud storage.
// • Subscribed users → ALL unlocked + saved folder files protected for life.
// • Free users → respect their existing expiry window; files with no expiry
//   timestamp get a 30-day protection fallback.
const UNLOCK_PROTECTION_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

const isUnlockEntryProtected = (f, subscribed) => {
    if (subscribed) return true;
    const expiry = f && f.expiry;
    if (expiry === 'Permanent') return true;
    if (expiry) {
        const d = new Date(expiry);
        return isNaN(d) ? true : d > new Date();
    }
    // No expiry timestamp → 30-day fallback window from unlockTime
    const base = f && f.unlockTime ? new Date(f.unlockTime) : null;
    if (!base || isNaN(base)) return true;
    return (Date.now() - base.getTime()) < UNLOCK_PROTECTION_WINDOW_MS;
};

const isFolderProtected = (folder, subscribed) => {
    if (subscribed) return true;
    if (folder && folder.expiryDate) {
        const d = new Date(folder.expiryDate);
        return isNaN(d) ? true : d > new Date();
    }
    // No explicit folder expiry → 30-day fallback from folder creation (safe default: protect)
    const base = folder && folder.createdAt ? new Date(folder.createdAt) : null;
    if (!base || isNaN(base)) return true;
    return (Date.now() - base.getTime()) < UNLOCK_PROTECTION_WINDOW_MS;
};

const getProtectedMediaUrls = async () => {
    const protectedUrls = new Set();
    const addUrl = (u) => { if (u && typeof u === 'string') protectedUrls.add(u); };
    for (const Model of [User, Studio, Admin]) {
        try {
            const docs = await Model.find({}, 'wallet.unlockedFiles uploadedData activePlan isPremium storagePlan planExpiryDate').lean();
            docs.forEach(d => {
                const subscribed = Model === Admin ? true : (Model === Studio ? isStudioSubscribed(d) : isUserSubscribed(d));
                (d.wallet?.unlockedFiles || []).forEach(f => {
                    if (isUnlockEntryProtected(f, subscribed)) addUrl(typeof f === 'string' ? f : f?.fileUrl);
                });
                (Array.isArray(d.uploadedData) ? d.uploadedData : []).forEach(folder => {
                    if (!isFolderProtected(folder, subscribed)) return;
                    (folder?.files || []).forEach(item => addUrl(typeof item === 'string' ? item : (item?.url || item?.fileUrl)));
                });
            });
        } catch (e) {
            console.log(`⚠️ Protected URL scan skipped ${Model.modelName}:`, e.message);
        }
    }
    return protectedUrls;
};

const getOrUpdateActiveStorage = async (fileSizeGB = 0.05, userMobile = null, userRole = null, projectId = null, overrideCloudId = null) => {
    try {
        let activeStorage = null;

        // 0. 🔥 ULTIMATE PRIORITY: Admin Forced Override Cloud (ImgBB/AWS etc.)
        if (overrideCloudId && mongoose.Types.ObjectId.isValid(overrideCloudId)) {
            activeStorage = await StorageConfig.findById(overrideCloudId);
            if (activeStorage && (activeStorage.usedStorageGB + fileSizeGB) < (activeStorage.maxLimitGB * 0.95)) {
                return activeStorage; // 🔥 Return Immediately! Ignore Project's old cloud.
            }
        }

        // 1. Priority: Agar Project ID hai (Edit Mode), toh usi Cloud par jao
        if (projectId && mongoose.Types.ObjectId.isValid(projectId)) {
            const project = await AlbumSelection.findById(projectId);
            if (project?.storageConfigId) {
                activeStorage = await StorageConfig.findById(project.storageConfigId);
                // Agar Cloud full hai, toh reset karo
                if (activeStorage && (activeStorage.usedStorageGB + fileSizeGB) >= (activeStorage.maxLimitGB * 0.95)) activeStorage = null;
            }
        }

        // 2. Priority: Route based on Role & Plan (Admin, Paid, Free)
        if (!activeStorage) {
            const settings = await PlatformSetting.findOne({ settingId: 'GLOBAL' });
            let targetCloudId = null;

            if (settings?.cloudRouting) {
                if (userRole === 'ADMIN' || userRole === 'OWNER') {
                    // 🔥 NAYA: Admin Cloud ID (Agar set nahi hai toh Paid me bhej do)
                    targetCloudId = settings.cloudRouting.adminCloudId || settings.cloudRouting.paidCloudId || settings.cloudRouting.freeCloudId;
                } else {
                    let isPaid = false;
                    if (userMobile) {
                        const studio = await Studio.findOne({ mobile: userMobile });
                        isPaid = (studio && studio.storagePlan && studio.storagePlan !== 'FREE');
                    }
                    targetCloudId = isPaid ? settings.cloudRouting.paidCloudId : settings.cloudRouting.freeCloudId;
                }
            }

            if (targetCloudId && mongoose.Types.ObjectId.isValid(targetCloudId)) {
                activeStorage = await StorageConfig.findById(targetCloudId);
                // Agar ye full hai, to null hone do taaki fallback chale
                if (activeStorage && (activeStorage.usedStorageGB + fileSizeGB) >= (activeStorage.maxLimitGB * 0.95)) activeStorage = null;
            }
        }

        // 3. Fallback: Default Active Cloud
        if (!activeStorage) activeStorage = await StorageConfig.findOne({ isActive: true });

        // 4. Backup: No cloud? Sabse khaali wala dhoondo
        if (!activeStorage) {
            activeStorage = await StorageConfig.findOneAndUpdate(
                { $expr: { $lt: ["$usedStorageGB", "$maxLimitGB"] } }, 
                { isActive: true },
                { new: true, sort: { createdAt: 1 } }
            );
        }

        // 5. 🚨 EMERGENCY FALLBACK: AWS S3 — only when NO usable StorageConfig exists at all,
        //    and only for Admins / Subscribed (Paid) Studios & Users.
        if (!activeStorage) {
            const fallbackAllowed = await canUseS3Fallback(userRole, userMobile);
            const s3Fallback = fallbackAllowed ? await getEmergencyS3Cloud() : null;
            if (s3Fallback) {
                console.warn(`⚠️ No active StorageConfig found — routing ${userRole || 'unknown'} upload to AWS S3 emergency fallback.`);
                await alertAdminCloudFallback('No usable StorageConfig in database', 'None configured');
                return s3Fallback;
            }
            throw new Error(fallbackAllowed
                ? "🚨 CRITICAL: No storage accounts have free space and AWS S3 fallback is not configured!"
                : "🚨 CRITICAL: No storage accounts available. Please configure a cloud in Super Admin settings.");
        }

        return activeStorage;
    } catch (error) {
        console.error("Auto-Router Error:", error);
        throw error;
    }
};

// ==============================================================
// 🛡️ HYBRID CLOUD ENGINE: DIRECT UPLOAD + SECURE STREAM PROXY
// ==============================================================
const AWS = require('aws-sdk');
const cloudinary = require('cloudinary').v2;
const { Readable } = require('stream');

// 🎭 AWS REKOGNITION CONFIGURATION
const rekognition = new AWS.Rekognition({
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    region: process.env.AWS_REGION || 'us-east-1'
});

// Helper: Convert base64 to buffer
const base64ToBuffer = (base64String) => {
    const base64Data = base64String.replace(/^data:image\/\w+;base64,/, '');
    return Buffer.from(base64Data, 'base64');
};

// Helper: Download image from URL to buffer
const downloadImageFromUrl = async (url) => {
    try {
        const response = await axios.get(url, { responseType: 'arraybuffer', timeout: 10000 });
        return Buffer.from(response.data, 'binary');
    } catch (error) {
        console.error(`❌ Failed to download image from ${url}:`, error.message);
        return null;
    }
};

// 🎭 Ensure an AWS Rekognition collection exists for a QR session (returns CollectionId)
const ensureQrCollection = async (sessionId) => {
    const collectionId = `snevio_qr_${sessionId}`;
    try {
        await rekognition.createCollection({ CollectionId: collectionId }).promise();
        console.log(`✅ Created Rekognition collection: ${collectionId}`);
    } catch (err) {
        if (err.code !== 'ResourceAlreadyExistsException') throw err;
    }
    return collectionId;
};

// 🎭 Index faces for newly uploaded QR photos in the background (batches of 5)
const indexQrSessionPhotos = async (sessionId, collectionId, photos) => {
    const CONCURRENCY = 5;
    for (let i = 0; i < photos.length; i += CONCURRENCY) {
        const batch = photos.slice(i, i + CONCURRENCY);
        await Promise.all(batch.map(async ({ photoKey, url }) => {
            try {
                const photoBuffer = await downloadImageFromUrl(url);
                if (!photoBuffer) {
                    console.log(`⏭️ Skipping face indexing (download failed): ${url}`);
                    return;
                }
                await rekognition.indexFaces({
                    CollectionId: collectionId,
                    Image: { Bytes: photoBuffer },
                    ExternalImageId: photoKey
                }).promise();
                await QrSession.updateOne(
                    { sessionId, 'uploadedPhotos.photoKey': photoKey },
                    { $set: { 'uploadedPhotos.$.indexed': true } }
                );
                console.log(`✅ Indexed faces for ${photoKey}`);
            } catch (err) {
                console.error(`❌ Failed to index faces for ${photoKey}:`, err.message);
            }
        }));
    }
};

// 🎭 Scan one QR session: Rekognition Collection search (1 API call) with compareFaces fallback
const scanQrSessionFaces = async (session, selfieBuffer) => {
    const matches = [];
    let processed = 0;
    const photos = session.uploadedPhotos || [];
    if (photos.length === 0) return { matches, processed };

    const indexedPhotos = photos.filter(p => p.indexed && p.photoKey);
    let collectionCoveredKeys = new Set();

    // Fast path: single SearchFacesByImage call against the session's collection
    if (session.rekognitionCollectionId && indexedPhotos.length > 0) {
        try {
            const searchResult = await rekognition.searchFacesByImage({
                CollectionId: session.rekognitionCollectionId,
                Image: { Bytes: selfieBuffer },
                FaceMatchThreshold: 85,
                MaxFaces: 100
            }).promise();

            // Dedupe ExternalImageIds, keeping the best similarity per photo
            const bestByKey = new Map();
            for (const faceMatch of searchResult.FaceMatches || []) {
                const key = faceMatch.Face && faceMatch.Face.ExternalImageId;
                if (!key) continue;
                const similarity = faceMatch.Similarity || 0;
                if (!bestByKey.has(key) || bestByKey.get(key) < similarity) {
                    bestByKey.set(key, similarity);
                }
            }

            for (const [key, similarity] of bestByKey) {
                const photo = photos.find(p => p.photoKey === key);
                if (!photo) continue;
                matches.push({
                    url: photo.url,
                    folderName: session.title,
                    sessionTitle: session.title,
                    confidence: Math.round(similarity),
                    sessionId: session.sessionId,
                    sessionTitle: session.title
                });
            }
            collectionCoveredKeys = new Set(indexedPhotos.map(p => p.photoKey));
            processed += indexedPhotos.length;
            console.log(`⚡ Collection search ${session.sessionId}: ${bestByKey.size} photo matches`);
        } catch (err) {
            console.error(`❌ SearchFacesByImage failed for ${session.sessionId}, using compareFaces fallback:`, err.message);
        }
    }

    // Fallback: compareFaces for photos not covered by the collection search
    // (legacy sessions without a collection, still-indexing photos, or search errors)
    const fallbackPhotos = photos.filter(p => !collectionCoveredKeys.has(p.photoKey));
    const CONCURRENCY = 5;
    for (let i = 0; i < fallbackPhotos.length; i += CONCURRENCY) {
        const batch = fallbackPhotos.slice(i, i + CONCURRENCY);
        const results = await Promise.all(batch.map(async (photo) => {
            try {
                const photoBuffer = await downloadImageFromUrl(photo.url);
                if (!photoBuffer) return null;
                const compareResult = await rekognition.compareFaces({
                    SourceImage: { Bytes: selfieBuffer },
                    TargetImage: { Bytes: photoBuffer },
                    SimilarityThreshold: 85
                }).promise();
                if (compareResult.FaceMatches && compareResult.FaceMatches.length > 0) {
                    const similarity = compareResult.FaceMatches[0].Similarity;
                    console.log(`✅ Match found: ${photo.url} - Similarity: ${similarity}%`);
                    return {
                        url: photo.url,
                        folderName: session.title,
                        sessionTitle: session.title,
                        confidence: Math.round(similarity),
                        sessionId: session.sessionId,
                        sessionTitle: session.title
                    };
                }
            } catch (err) {
                console.error(`❌ Error processing QR photo ${photo.url}:`, err.message);
            }
            return null;
        }));
        for (const r of results) if (r) matches.push(r);
        processed += batch.length;
    }

    return { matches, processed };
};

// 🚀 NEW API: GENERATE DIRECT UPLOAD SIGNATURE (For 12GB+ Files on Cloudinary/AWS)
app.post('/api/auth/generate-upload-signature', authenticateToken, async (req, res) => {
    try {
        // 🔥 NAYA: Front-end ab targetFolder aur overrideCloudId bhi bhejega
        const { fileName, fileType, fileSizeGB, targetFolder, overrideCloudId } = req.body;
        
        // Cloudinary ke hisaab se folder ka naam saaf karo (special chars hatao)
        const safeFolderName = targetFolder ? targetFolder.replace(/[^a-zA-Z0-9_-]/g, '_') : 'Uncategorized';
        const cloudFolder = `snevio_vault/${safeFolderName}`;
        
        // 🛑 SMART LIMIT CHECK
        const settings = await PlatformSetting.findOne({ settingId: 'GLOBAL' });
        let maxAllowedMB = 5000; // default 5GB for Direct
        let isPaid = false;

        // 🔥 FIX: Let ADMIN/OWNER bypass limits based on Admin Settings
        if (req.user && (req.user.role === 'ADMIN' || req.user.role === 'OWNER')) {
            maxAllowedMB = settings?.cloudRouting?.adminMaxFileMB ? Number(settings.cloudRouting.adminMaxFileMB) : 50000; 
        } 
        else if (req.user && req.user.role === 'STUDIO') {
            const studio = await Studio.findOne({ mobile: req.user.mobile });
            isPaid = studio && studio.storagePlan && studio.storagePlan !== 'FREE';
            if (settings && settings.cloudRouting) {
                maxAllowedMB = isPaid ? Number(settings.cloudRouting.paidMaxFileMB) : Number(settings.cloudRouting.freeMaxFileMB);
            }
        }

        if ((fileSizeGB * 1024) > maxAllowedMB) {
            return res.status(413).json({ success: false, directUpload: false, message: `File too large! Your current plan allows max ${maxAllowedMB}MB per file.` });
        }

        // 1. Storage Router se Active Cloud Pata Karo (With Override Logic)
        const activeCloud = await getOrUpdateActiveStorage(fileSizeGB || 0.05, req.user?.mobile, req.user?.role, null, overrideCloudId);

        // 2. 🟢 CLOUDINARY DIRECT UPLOAD
        if (activeCloud.provider === 'CLOUDINARY') {
            cloudinary.config({ cloud_name: activeCloud.credentials.cloudName, api_key: activeCloud.credentials.apiKey, api_secret: activeCloud.credentials.apiSecret });
            const timestamp = Math.round((new Date).getTime() / 1000);
            
            // 🔥 FIX: Use the dynamic cloudFolder instead of hardcoded 'snevio_vault'
            const signature = cloudinary.utils.api_sign_request({ timestamp: timestamp, folder: cloudFolder }, activeCloud.credentials.apiSecret);
            
            return res.json({ 
                success: true, directUpload: true, provider: 'CLOUDINARY', 
                cloudName: activeCloud.credentials.cloudName, apiKey: activeCloud.credentials.apiKey, timestamp, signature, folder: cloudFolder 
            });
        } 
        // 3. 🟢 AWS S3 / CLOUDFLARE R2 / STORJ DIRECT UPLOAD (Pre-Signed URL)
        else if (['AWS_S3', 'CLOUDFLARE_R2', 'STORJ'].includes(activeCloud.provider)) {
            const s3 = new AWS.S3({
                accessKeyId: activeCloud.credentials.apiKey, secretAccessKey: activeCloud.credentials.apiSecret, region: activeCloud.credentials.region || 'us-east-1', signatureVersion: 'v4',
                endpoint: activeCloud.provider === 'STORJ' ? 'https://gateway.storjshare.io' : (activeCloud.provider === 'CLOUDFLARE_R2' ? activeCloud.credentials.cloudName : undefined)
            });

            const cleanFileName = fileName ? fileName.replace(/\s+/g, '_') : 'snevio_media';
            // 🔥 FIX: Use dynamic cloudFolder for AWS/S3 too
            const fileKey = `${cloudFolder}/${Date.now()}_${cleanFileName}`;
            
            // Generate a 1-Hour Valid URL for Frontend to push file directly
            // 🛡️ Omit ACL when the bucket enforces BucketOwnerEnforced (ACLs disabled)
            const omitAcl = await bucketEnforcesOwnership(s3, activeCloud.credentials.bucketName);
            const signedUrl = await s3.getSignedUrlPromise('putObject', {
                Bucket: activeCloud.credentials.bucketName, Key: fileKey, Expires: 3600, ContentType: fileType || 'application/octet-stream', CacheControl: 'public, max-age=31536000, immutable',
                ...(omitAcl ? {} : { ACL: 'public-read' })
            });
            
            return res.json({ 
                success: true, directUpload: true, provider: activeCloud.provider, 
                signedUrl, publicUrl: signedUrl.split('?')[0] // URL which client will save after upload
            });
        } 
        
        // 4. 🔴 IMGBB OR MEGA (Direct upload dangerous/not supported, fallback to Proxy Stream)
        return res.json({ success: true, directUpload: false, provider: activeCloud.provider, message: "Use Proxy Stream for this provider." });

    } catch (error) {
        console.error("Signature Gen Error:", error);
        res.status(500).json({ success: false, message: "Failed to generate upload signature." });
    }
});

// ==============================================================
// 🛡️ SECURE STREAM PROXY UPLOADER (For MEGA/IMGBB or Small Files)
// ==============================================================
app.post('/api/auth/proxy-upload', authenticateToken, upload.single('file'), async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ success: false, message: "No file provided" });
        
        const isImage = req.file.mimetype.startsWith('image/');
        const fileSizeGB = req.file.size / (1024 * 1024 * 1024);
        let filePath = req.file.path;  // 🔥 FIX: 'const' ko 'let' kar diya!
        const fileSizeMB = req.file.size / (1024 * 1024);

        // 🔥 THE FIX 1: Extract projectId & overrideCloudId
        const { projectId, skipPreview, overrideCloudId } = req.body; 

        // 🛑 SMART PROXY LIMIT CHECK
        const settings = await PlatformSetting.findOne({ settingId: 'GLOBAL' });
        let maxAllowedMB = 100; // Absolute max for Proxy to prevent crash
        let isPaid = false;
        let defaultFreeAlloc = 5;

        if (settings && settings.cloudRouting) {
            defaultFreeAlloc = Number(settings.cloudRouting.defaultFreeStorageGB) || 5;
        }

        if (req.user && req.user.role === 'STUDIO') {
            const studioData = await Studio.findOne({ mobile: req.user.mobile });
            if (studioData) {
                isPaid = studioData.storagePlan && studioData.storagePlan !== 'FREE';
                if (settings && settings.cloudRouting) {
                    const userPlanLimit = isPaid ? Number(settings.cloudRouting.paidMaxFileMB) : Number(settings.cloudRouting.freeMaxFileMB);
                    maxAllowedMB = Math.min(100, userPlanLimit); 
                }

                if (fileSizeMB > maxAllowedMB) { 
                    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
                    return res.status(413).json({ success: false, message: `File too large! Your plan allows max ${maxAllowedMB}MB per file in proxy mode.` });
                }

                const allocated = studioData.allocatedStorageGB || (isPaid ? 5 : defaultFreeAlloc); 
                const used = studioData.usedStorageGB || 0;
                
                if (used + fileSizeGB > allocated) {
                    if (fs.existsSync(filePath)) fs.unlinkSync(filePath); 
                    return res.status(403).json({ success: false, message: `Storage Limit Exceeded! You have used ${used.toFixed(2)}GB of your ${allocated}GB plan.` });
                }
            }
        }

        // 🔥 THE FIX 2: Single clean call to active cloud router (with Override)
        let activeCloud;
        try {
            activeCloud = await getOrUpdateActiveStorage(fileSizeGB, req.user?.mobile, req.user?.role, projectId, overrideCloudId);
        } catch (routeErr) {
            // Router itself failed → last-resort AWS S3 emergency fallback (subscribed only)
            const fallbackAllowed = await canUseS3Fallback(req.user?.role, req.user?.mobile || req.user?.email);
            activeCloud = fallbackAllowed ? await getEmergencyS3Cloud() : null;
            if (!activeCloud) {
                if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
                if (!fallbackAllowed) {
                    return res.status(503).json({ success: false, message: "Primary cloud temporarily unavailable. Upgrade to a Pro plan for automatic AWS backup." });
                }
                throw routeErr;
            }
            console.warn(`⚠️ Storage router failed (${routeErr.message}) — using AWS S3 emergency fallback.`);
            await alertAdminCloudFallback(routeErr.message, 'Storage Router');
        }

        // 🔥 BACKEND CRASH PROTECTOR: Agar cloud config nahi mili, toh crash hone se roko
        if (!activeCloud) {
            if (fs.existsSync(filePath)) fs.unlinkSync(filePath); // Temp file delete karo
            console.error("🚨 CRASH AVOIDED: No active cloud storage found for this project.");
            return res.status(400).json({ success: false, message: "Storage Configuration missing! Make sure a Cloud is active." });
        }

        // 🛑 THE FIX 3: IMGBB Video Crash Protector (S3 fallback only for subscribed plans)
        if (activeCloud.provider === 'IMGBB' && !isImage) {
            const fallbackAllowed = await canUseS3Fallback(req.user?.role, req.user?.mobile || req.user?.email);
            const s3Fallback = fallbackAllowed ? await getEmergencyS3Cloud() : null;
            if (s3Fallback) {
                console.warn('⚠️ IMGBB cannot store videos — rerouting to AWS S3 emergency fallback.');
                await alertAdminCloudFallback('IMGBB does not support video files', `${activeCloud.nickname} (IMGBB)`);
                activeCloud = s3Fallback;
            } else {
                if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
                console.error("🚨 CRASH AVOIDED: IMGBB rejected a video upload.");
                return res.status(400).json({ success: false, message: fallbackAllowed
                    ? "IMGBB does not support videos and AWS S3 fallback is not configured. Please set Cloudinary or S3 as your active storage."
                    : "IMGBB does not support videos. Upgrade to a Pro plan for automatic AWS backup, or ask admin to set Cloudinary/S3 as active storage." });
            }
        }

        // 🛡️ IMAGE DECODE GUARD: sharp cannot decode every "image/*" upload
        // (iPhone HEIC, odd camera RAW, corrupt files). Probe once — if it
        // fails we still upload the ORIGINAL bytes (clouds accept any file);
        // we only skip compression + watermark preview.
        let sharpReadable = false;
        if (isImage) {
            try {
                const meta = await sharp(filePath, { failOn: 'none' }).metadata();
                sharpReadable = !!(meta && meta.width && meta.height);
            } catch (probeErr) {
                console.warn(`⚠️ sharp could not decode ${req.file.originalname} (${req.file.mimetype}) — uploading original without watermark:`, probeErr.message);
            }
        }

        let uploadedUrl = '';
        let previewUrl = '';

        console.log(`☁️ Secure Proxy Stream: Uploading to ${activeCloud.provider} (${activeCloud.nickname})`);

        // 🔥 THE ULTIMATE FIX: Smart Auto-Compress for MAX Quality (Target 7.5MB - 9.0MB)
        // 🛑 RULE: Agar file pehle se 9.0 MB se chhoti hai, toh yeh IF block chalega hi nahi! (100% Original file jayegi)
        if (activeCloud.provider === 'CLOUDINARY' && isImage && sharpReadable && fileSizeMB > 9.0) {
            console.log(`⚠️ Heavy Image Detected (${fileSizeMB.toFixed(2)}MB). Compressing to sweet spot (7.5MB - 9.0MB)...`);
            const compressedPath = filePath + '_comp.jpg';
            let currentQuality = 100; 
            let finalSizeMB = fileSizeMB;

            // Jab tak size 9.0MB se bada hai, quality ko bohot thoda-thoda (4%) kam karenge
            while (currentQuality >= 50) {
                await sharp(filePath)
                    .jpeg({ quality: currentQuality, chromaSubsampling: '4:4:4' }) 
                    .toFile(compressedPath);
                
                const stats = fs.statSync(compressedPath);
                finalSizeMB = stats.size / (1024 * 1024);
                
                // Agar file 9.0 MB ke neeche aa gayi (mostly 8.something ya 7.something par aayegi), toh loop rok do!
                if (finalSizeMB <= 9.0) {
                    console.log(`✅ Perfect Size Reached: ${currentQuality}%. New Size: ${finalSizeMB.toFixed(2)} MB`);
                    break;
                }
                
                currentQuality -= 4; // 🔥 Sirf 4% ka drop, taaki file ekdum se 3MB ki na ho jaye
            }

            // Original file hatao aur compressed file rakh lo
            if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
            filePath = compressedPath; 
        }

        let watermarkedBuffer = null;

        // 🎨 WATERMARK PROCESSING (skipped safely when sharp can't decode the file)
        if (isImage && sharpReadable && skipPreview !== 'true') {
            try {
            const image = sharp(filePath);
            const metadata = await image.metadata();
            
            const finalWidth = Math.min(metadata.width, 800);
            const scaleFactor = finalWidth / metadata.width;
            const finalHeight = Math.round(metadata.height * scaleFactor);
            const fontSize = Math.floor(finalWidth * 0.08); 

            const svgWatermark = `<svg width="${finalWidth}" height="${finalHeight}"><text x="50%" y="50%" text-anchor="middle" fill="rgba(255,255,255,0.6)" font-size="${fontSize}" font-family="Arial" font-weight="bold" transform="rotate(-30 ${finalWidth/2} ${finalHeight/2})">SNEVIO PREVIEW</text></svg>`;

            watermarkedBuffer = await image
                .resize({ width: finalWidth })
                .composite([{ input: Buffer.from(svgWatermark), gravity: 'center' }])
                .jpeg({ quality: 75 })
                .toBuffer();
            } catch (wmErr) {
                console.warn(`⚠️ Watermark preview skipped for ${req.file.originalname}:`, wmErr.message);
                watermarkedBuffer = null;
            }
        }

        // 🚀 CLOUD UPLOAD LOGIC (retryable — falls back to AWS S3 on runtime failure)
        const uploadViaCloud = async (cloud) => {
            let upUrl = '';
            let prevUrl = '';
            if (cloud.provider === 'CLOUDINARY') {
                cloudinary.config({ cloud_name: cloud.credentials.cloudName, api_key: cloud.credentials.apiKey, api_secret: cloud.credentials.apiSecret });
                const uploadToCloudinary = (fileLoc) => new Promise((resolve, reject) => {
                    const stream = cloudinary.uploader.upload_stream(
                        { resource_type: 'auto', chunk_size: 8000000, folder: 'snevio/media' },
                        (error, result) => { if (result) resolve(result); else reject(error); }
                    );
                    fs.createReadStream(fileLoc).pipe(stream);
                });
                const result = await uploadToCloudinary(filePath);
                upUrl = result.secure_url;
                if (isImage && skipPreview !== 'true') {
                    const uploadIndex = upUrl.indexOf('/upload/');
                    prevUrl = `${upUrl.slice(0, uploadIndex + 8)}c_scale,w_800,q_auto/l_text:Arial_60_bold:SNEVIO PREVIEW,co_white,o_50,a_-30/${upUrl.slice(uploadIndex + 8)}`;
                } else {
                    prevUrl = upUrl;
                }
            } else if (cloud.provider === 'IMGBB') {
                // 🔥 MEMORY OPTIMIZATION FOR IMGBB (Prevents RAM Spikes)
                const base64Data = fs.readFileSync(filePath, { encoding: 'base64' });
                const imgbbRes = await axios.post(`https://api.imgbb.com/1/upload?key=${cloud.credentials.apiKey}`, new URLSearchParams({ image: base64Data }));
                upUrl = imgbbRes.data.data.url;
                if (isImage && watermarkedBuffer) {
                    const previewRes = await axios.post(`https://api.imgbb.com/1/upload?key=${cloud.credentials.apiKey}`, new URLSearchParams({ image: watermarkedBuffer.toString('base64') }));
                    prevUrl = previewRes.data.data.url;
                } else {
                    prevUrl = upUrl;
                }
            } else if (cloud.provider === 'MEGA') {
                const originalBuffer = fs.readFileSync(filePath); // Only load buffer if it's MEGA
                const megaStorage = await new Storage({ email: cloud.credentials.apiKey, password: cloud.credentials.apiSecret }).ready;
                const megaFile = await megaStorage.upload(req.file.originalname, originalBuffer).complete;
                upUrl = await megaFile.link();
                prevUrl = (isImage && watermarkedBuffer) ? await (await megaStorage.upload(`preview_${req.file.originalname}`, watermarkedBuffer).complete).link() : upUrl;
            } else if (['AWS_S3', 'CLOUDFLARE_R2', 'STORJ'].includes(cloud.provider)) {
                const s3 = new AWS.S3({
                    accessKeyId: cloud.credentials.apiKey, secretAccessKey: cloud.credentials.apiSecret, region: cloud.credentials.region || 'us-east-1',
                    endpoint: cloud.provider === 'STORJ' ? 'https://gateway.storjshare.io' : (cloud.provider === 'CLOUDFLARE_R2' ? cloud.credentials.cloudName : undefined)
                });
                const contentType = req.file.mimetype || 'application/octet-stream';
                const originalParams = {
                    Bucket: cloud.credentials.bucketName,
                    Key: `snevio/media/${Date.now()}_${req.file.originalname.replace(/\s+/g, '_')}`,
                    Body: fs.createReadStream(filePath),
                    ContentType: contentType,
                    CacheControl: 'public, max-age=31536000, immutable'
                };
                upUrl = (await s3UploadSmart(s3, originalParams)).Location;
                prevUrl = (isImage && watermarkedBuffer) ? (await s3UploadSmart(s3, {
                    Bucket: cloud.credentials.bucketName,
                    Key: `snevio/media/preview_${Date.now()}_${req.file.originalname.replace(/\s+/g, '_')}`,
                    Body: watermarkedBuffer,
                    ContentType: 'image/jpeg',
                    CacheControl: 'public, max-age=31536000, immutable'
                })).Location : upUrl;
            } else {
                throw new Error(`Unsupported cloud provider: ${cloud.provider}`);
            }
            return { uploadedUrl: upUrl, previewUrl: prevUrl || upUrl };
        };

        let uploadResult;
        try {
            uploadResult = await uploadViaCloud(activeCloud);
        } catch (uploadErr) {
            // 🚨 RUNTIME FALLBACK: primary cloud failed mid-upload → retry once on AWS S3 (subscribed only)
            const fallbackAllowed = await canUseS3Fallback(req.user?.role, req.user?.mobile || req.user?.email);
            const s3Fallback = (!fallbackAllowed || activeCloud.provider === 'AWS_S3') ? null : await getEmergencyS3Cloud();
            if (!s3Fallback) {
                if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
                if (!fallbackAllowed) {
                    return res.status(503).json({ success: false, message: "Primary cloud temporarily unavailable. Upgrade to a Pro plan for automatic AWS backup." });
                }
                throw uploadErr;
            }
            console.warn(`⚠️ Cloud "${activeCloud.nickname}" (${activeCloud.provider}) failed: ${uploadErr.message} — retrying on AWS S3 emergency fallback.`);
            await alertAdminCloudFallback(uploadErr.message, `${activeCloud.nickname} (${activeCloud.provider})`);
            activeCloud = s3Fallback;
            uploadResult = await uploadViaCloud(s3Fallback);
        }
        uploadedUrl = uploadResult.uploadedUrl;
        previewUrl = uploadResult.previewUrl;

        activeCloud.usedStorageGB = parseFloat((activeCloud.usedStorageGB + fileSizeGB).toFixed(4));
        await activeCloud.save();

        if (req.user && req.user.role === 'STUDIO') await Studio.updateOne({ mobile: req.user.mobile }, { $inc: { usedStorageGB: fileSizeGB } }, { strict: false });

        // 🧹 TEMP FILE CLEANUP
        if (fs.existsSync(filePath)) { fs.unlinkSync(filePath); console.log(`🧹 Disk space cleared.`); }

        res.json({ success: true, url: uploadedUrl, previewUrl: previewUrl || uploadedUrl, provider: activeCloud.provider });

    } catch (error) {
        // 🧾 STRUCTURED ERROR LOG — real reason lands in Render logs
        console.error("🚨 CLOUD UPLOAD CRASHED!", {
            message: error?.message,
            stack: error?.stack,
            file: req.file ? { name: req.file.originalname, mimetype: req.file.mimetype, size: req.file.size } : null,
            user: req.user ? { mobile: req.user.mobile, role: req.user.role } : null
        });
        if (req.file && req.file.path && fs.existsSync(req.file.path)) {
            try { fs.unlinkSync(req.file.path); } catch (_) {}
        }
        const reason = String(error?.message || 'unknown error').replace(/\s+/g, ' ').slice(0, 180);
        res.status(500).json({ success: false, message: `Secure upload failed: ${reason}` });
    }
});

// ==============================================================
// 🖼️ STUDIO MINI-WEBSITE PROFILE MEDIA UPLOAD (Plan-based cloud routing)
// Reuses the SAME Super Admin cloud router as event/client uploads
// ==============================================================
app.post('/api/studio/upload-profile-media', authenticateToken, upload.single('file'), async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ success: false, message: "No image file provided" });
        if (!req.file.mimetype.startsWith('image/')) {
            if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
            return res.status(400).json({ success: false, message: "Only image files are allowed for profile media" });
        }

        // 1. Find the logged-in studio (same robust lookup as PUT /api/studio/public-profile)
        const rawId = req.user.mobile || req.user.email || '';
        const cleanId = getCleanMobile(rawId);
        const studioQuery = rawId.includes('@')
            ? { email: cleanId.toLowerCase() }
            : { mobile: { $in: Array.from(new Set([rawId, cleanId].filter(Boolean))) } };
        const studio = await Studio.findOne(studioQuery).select('mobile email storagePlan allocatedStorageGB usedStorageGB activePlan planExpiryDate');
        if (!studio) {
            if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
            return res.status(404).json({ success: false, message: 'Studio account not found' });
        }

        const fileSizeGB = req.file.size / (1024 * 1024 * 1024);

        // 2. 🛑 PLAN STORAGE QUOTA CHECK (same rules as proxy-upload)
        const settings = await PlatformSetting.findOne({ settingId: 'GLOBAL' });
        const defaultFreeAlloc = Number(settings?.cloudRouting?.defaultFreeStorageGB) || 5;
        const isPaid = studio.storagePlan && studio.storagePlan !== 'FREE';
        const allocated = studio.allocatedStorageGB || (isPaid ? 5 : defaultFreeAlloc);
        const used = studio.usedStorageGB || 0;
        if (used + fileSizeGB > allocated) {
            if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
            return res.status(403).json({ success: false, message: `Storage Limit Exceeded! You have used ${used.toFixed(2)}GB of your ${allocated}GB plan.` });
        }

        // 3. ☁️ Resolve cloud:
        //    👑 Subscribed studios → prefer AWS S3 (permanent brand assets), else Admin routing
        //    🆓 Free studios → Admin-selected cloud only (no S3 emergency fallback)
        const studioSubscribed = isStudioSubscribed(studio);
        let activeCloud = null;
        if (studioSubscribed) {
            activeCloud = await getEmergencyS3Cloud();
            if (activeCloud) console.log(`👑 Subscribed studio ${studio.mobile} — routing mini-site media to AWS S3.`);
        }
        if (!activeCloud) {
            let overrideCloudId = null;
            try {
                const planId = studio.activePlan && studio.activePlan.id;
                const planName = studio.activePlan && studio.activePlan.planName;
                let planDoc = null;
                if (planId && mongoose.Types.ObjectId.isValid(planId)) planDoc = await SubscriptionPlan.findById(planId);
                if (!planDoc && planName) planDoc = await SubscriptionPlan.findOne({ planName });
                if (planDoc && planDoc.storageConfigId && mongoose.Types.ObjectId.isValid(planDoc.storageConfigId)) overrideCloudId = planDoc.storageConfigId;
            } catch (planErr) { /* plan lookup is best-effort, router has fallbacks */ }

            try {
                activeCloud = await getOrUpdateActiveStorage(fileSizeGB, req.user.mobile, req.user.role, null, overrideCloudId);
            } catch (routeErr) {
                const fallbackAllowed = studioSubscribed || (await canUseS3Fallback(req.user?.role, req.user?.mobile || req.user?.email));
                activeCloud = fallbackAllowed ? await getEmergencyS3Cloud() : null;
                if (!activeCloud) {
                    if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
                    if (!fallbackAllowed) {
                        return res.status(503).json({ success: false, message: "Primary cloud temporarily unavailable. Upgrade to a Pro plan for automatic AWS backup." });
                    }
                    throw routeErr;
                }
                console.warn(`⚠️ Storage router failed (${routeErr.message}) — using AWS S3 emergency fallback for profile media.`);
                await alertAdminCloudFallback(routeErr.message, 'Storage Router');
            }
        }

        if (!activeCloud) {
            if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
            return res.status(400).json({ success: false, message: "No active cloud storage configured. Ask Super Admin to set one up." });
        }

        // 4. Validate credentials for the resolved provider (clear errors instead of 500)
        const validateCloudCreds = (cloud) => {
            const c = cloud.credentials || {};
            if (cloud.provider === 'CUSTOM') return 'Cloud provider "CUSTOM" is not supported for profile media uploads.';
            const missing = [];
            if (cloud.provider === 'CLOUDINARY') {
                ['cloudName', 'apiKey', 'apiSecret'].forEach(k => { if (!c[k]) missing.push(k); });
            } else if (['AWS_S3', 'CLOUDFLARE_R2', 'STORJ'].includes(cloud.provider)) {
                ['apiKey', 'apiSecret', 'bucketName'].forEach(k => { if (!c[k]) missing.push(k); });
            } else if (cloud.provider === 'IMGBB') {
                if (!c.apiKey) missing.push('apiKey');
            } else if (cloud.provider === 'MEGA') {
                if (!c.apiKey || !c.apiSecret) missing.push('apiKey/apiSecret');
            } else {
                return `Cloud provider "${cloud.provider}" is not supported for profile media uploads.`;
            }
            return missing.length > 0 ? `Cloud "${cloud.nickname || cloud.provider}" is missing credentials: ${missing.join(', ')}.` : null;
        };

        let credsError = validateCloudCreds(activeCloud);
        if (credsError) {
            // Primary cloud unusable → AWS S3 emergency fallback (subscribed studios only)
            const fallbackAllowed = studioSubscribed || (await canUseS3Fallback(req.user?.role, req.user?.mobile || req.user?.email));
            const s3Fallback = fallbackAllowed ? await getEmergencyS3Cloud() : null;
            if (s3Fallback && !validateCloudCreds(s3Fallback)) {
                console.warn(`⚠️ ${credsError} — rerouting profile media to AWS S3 emergency fallback.`);
                await alertAdminCloudFallback(credsError, `${activeCloud.nickname || activeCloud.provider} (${activeCloud.provider})`);
                activeCloud = s3Fallback;
                credsError = null;
            } else {
                if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
                if (!fallbackAllowed) {
                    return res.status(503).json({ success: false, message: "Primary cloud temporarily unavailable. Upgrade to a Pro plan for automatic AWS backup." });
                }
                return res.status(400).json({ success: false, message: credsError + ' Please update it in Super Admin settings.' });
            }
        }

        // 5. Upload to the assigned cloud (no watermark, clean profile folder)
        const safeName = (req.file.originalname || 'image').replace(/\s+/g, '_').replace(/[^a-zA-Z0-9._-]/g, '');
        const profileFolder = `snevio/studios/${(studio.mobile || 'studio').toString().replace(/\D/g, '').slice(-10)}`;

        const uploadProfileMedia = async (cloud) => {
            const c = cloud.credentials || {};
            if (cloud.provider === 'CLOUDINARY') {
                cloudinary.config({ cloud_name: c.cloudName, api_key: c.apiKey, api_secret: c.apiSecret });
                return await new Promise((resolve, reject) => {
                    const stream = cloudinary.uploader.upload_stream(
                        { resource_type: 'auto', chunk_size: 8000000, folder: profileFolder },
                        (error, result) => { if (result) resolve(result.secure_url); else reject(error); }
                    );
                    fs.createReadStream(req.file.path).pipe(stream);
                });
            } else if (['AWS_S3', 'CLOUDFLARE_R2', 'STORJ'].includes(cloud.provider)) {
                const s3 = new AWS.S3({
                    accessKeyId: c.apiKey, secretAccessKey: c.apiSecret, region: c.region || 'us-east-1', signatureVersion: 'v4',
                    endpoint: cloud.provider === 'STORJ' ? 'https://gateway.storjshare.io' : (cloud.provider === 'CLOUDFLARE_R2' ? c.cloudName : undefined)
                });
                return (await s3UploadSmart(s3, {
                    Bucket: c.bucketName,
                    Key: `${profileFolder}/${Date.now()}_${safeName}`,
                    Body: fs.createReadStream(req.file.path),
                    ContentType: req.file.mimetype || 'image/jpeg',
                    CacheControl: 'public, max-age=31536000, immutable'
                })).Location;
            } else if (cloud.provider === 'IMGBB') {
                const base64Data = fs.readFileSync(req.file.path, { encoding: 'base64' });
                const imgbbRes = await axios.post(`https://api.imgbb.com/1/upload?key=${c.apiKey}`, new URLSearchParams({ image: base64Data }));
                return imgbbRes.data.data.url;
            } else {
                const originalBuffer = fs.readFileSync(req.file.path);
                const megaStorage = await new Storage({ email: c.apiKey, password: c.apiSecret }).ready;
                return await (await megaStorage.upload(safeName, originalBuffer).complete).link();
            }
        };

        let uploadedUrl;
        try {
            uploadedUrl = await uploadProfileMedia(activeCloud);
        } catch (uploadErr) {
            // 🚨 RUNTIME FALLBACK: primary cloud failed → retry once on AWS S3 (subscribed studios only)
            const fallbackAllowed = studioSubscribed || (await canUseS3Fallback(req.user?.role, req.user?.mobile || req.user?.email));
            const s3Fallback = (!fallbackAllowed || activeCloud.provider === 'AWS_S3') ? null : await getEmergencyS3Cloud();
            if (!s3Fallback) {
                if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
                if (!fallbackAllowed) {
                    return res.status(503).json({ success: false, message: "Primary cloud temporarily unavailable. Upgrade to a Pro plan for automatic AWS backup." });
                }
                throw uploadErr;
            }
            console.warn(`⚠️ Cloud "${activeCloud.nickname}" (${activeCloud.provider}) failed profile upload: ${uploadErr.message} — retrying on AWS S3 emergency fallback.`);
            await alertAdminCloudFallback(uploadErr.message, `${activeCloud.nickname} (${activeCloud.provider})`);
            activeCloud = s3Fallback;
            uploadedUrl = await uploadProfileMedia(s3Fallback);
        }

        // 6. Update storage usage (cloud + studio) and cleanup temp file
        activeCloud.usedStorageGB = parseFloat((activeCloud.usedStorageGB + fileSizeGB).toFixed(4));
        await activeCloud.save();
        await Studio.updateOne({ mobile: studio.mobile }, { $inc: { usedStorageGB: fileSizeGB } }, { strict: false });

        if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);

        console.log(`🖼️ Mini-Website media uploaded via ${activeCloud.provider} (${activeCloud.nickname}) for studio ${studio.mobile}`);
        res.json({ success: true, url: uploadedUrl, provider: activeCloud.provider });

    } catch (error) {
        console.error("🚨 Profile Media Upload Error:", error);
        if (req.file && req.file.path && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
        res.status(500).json({ success: false, message: error.message || "Profile media upload failed" });
    }
});

// ==============================================================
// 🚀 DYNAMIC MULTI-CLOUD UPLOAD ROUTE (USER DATA)
// ==============================================================
app.post('/api/auth/admin-add-user-cloud', authenticateToken, async (req, res) => {
    const mobile = getCleanMobile(req.body.mobile); 
    let { type, name, location, addedBy, folderName, subFolderName, expiryDays, downloadLimit, email, fileUrls, imageCost, videoCost, unlockValidity, uploaderName, uploaderRole } = req.body; 

    if (folderName === 'undefined' || folderName === 'null') folderName = '';
    if (name === 'undefined' || name === 'null') name = 'Client';
    const finalFolderName = (folderName && folderName.trim() !== '') ? folderName.trim() : 'Snevio Photography';

    const iCost = (imageCost && parseInt(imageCost) >= 0) ? parseInt(imageCost) : 5;
    const vCost = (videoCost && parseInt(videoCost) >= 0) ? parseInt(videoCost) : 10;

    try {
        const filePaths = Array.isArray(fileUrls) ? fileUrls : [];
        
        // 🛑 ANTI-EMPTY FOLDER SHIELD: Agar fileUrls khali hai, toh DB me save mat karo!
        if (filePaths.length === 0) {
            return res.status(400).json({ success: false, message: "Upload failed on the cloud. Database aborted creating an empty folder." });
        }
        
        // 1. SMART ROUTER: Estimate size and update Active Storage
        // Default estimate: Assume each file is around 5MB (0.005 GB) if calculating directly from URLs
        const estimatedSizeGB = filePaths.length * 0.005; 
        const activeCloud = await getOrUpdateActiveStorage(estimatedSizeGB, req.user?.mobile, req.user?.role);
        
        // Update the usage counter dynamically
        activeCloud.usedStorageGB = parseFloat((activeCloud.usedStorageGB + estimatedSizeGB).toFixed(4));
        await activeCloud.save();
        
        // Log the routing path for debugging
        console.log(`☁️ Route Active: Saving data to [${activeCloud.nickname}] via ${activeCloud.provider}`);

        const existingAccount = await findAccount(mobile); 

        let expiryDate = null;
        if (expiryDays && parseInt(expiryDays) > 0) {
            expiryDate = new Date();
            expiryDate.setDate(expiryDate.getDate() + parseInt(expiryDays));
        }
        const dLimit = (downloadLimit && parseInt(downloadLimit) > 0) ? parseInt(downloadLimit) : 0; 

        if (existingAccount) {
            let currentData = [];
            if (existingAccount.data.uploadedData) {
                if (Array.isArray(existingAccount.data.uploadedData)) {
                    currentData = existingAccount.data.uploadedData;
                } else if (typeof existingAccount.data.uploadedData === 'object' && existingAccount.data.uploadedData !== null) {
                    currentData = Object.values(existingAccount.data.uploadedData);
                } else if (typeof existingAccount.data.uploadedData === 'string') {
                    currentData = [existingAccount.data.uploadedData];
                }
            }
            
            if (currentData.length > 0 && typeof currentData[0] === 'string') {
                currentData = [{ folderName: 'Legacy Uploads', files: currentData, isDefault: false }];
            }
            currentData = currentData.filter(item => typeof item === 'object' && item !== null);

            let folderIndex = currentData.findIndex(f => f.folderName === finalFolderName);
            
            if (folderIndex > -1) {
                if (subFolderName) {
                    if (!currentData[folderIndex].subFolders) currentData[folderIndex].subFolders = [];
                    let subIndex = currentData[folderIndex].subFolders.findIndex(sf => sf.name === subFolderName);
                    if (subIndex > -1) {
                        currentData[folderIndex].subFolders[subIndex].files = [...(currentData[folderIndex].subFolders[subIndex].files || []), ...filePaths];
                    } else {
                        currentData[folderIndex].subFolders.push({ name: subFolderName, files: filePaths });
                    }
                } else {
                    currentData[folderIndex].files = [...(currentData[folderIndex].files || []), ...filePaths];
                }

                currentData[folderIndex].expiryDate = expiryDate;
                currentData[folderIndex].downloadLimit = dLimit;
                currentData[folderIndex].imageCost = iCost;
                currentData[folderIndex].videoCost = vCost;
                if (unlockValidity) currentData[folderIndex].unlockValidity = unlockValidity;

            } else {
                const newFolder = {
                    folderName: finalFolderName,
                    files: subFolderName ? [] : filePaths,
                    subFolders: subFolderName ? [{ name: subFolderName, files: filePaths }] : [],
                    isDefault: finalFolderName === 'Snevio Photography',
                    expiryDate: expiryDate,
                    downloadLimit: dLimit,
                    downloadCount: 0,
                    imageCost: iCost,
                    videoCost: vCost,
                    unlockValidity: finalFolderName === 'Snevio Photography' ? '24 Hours' : (unlockValidity || '24 Hours'),
                    uploaderName: uploaderName || 'Snevio Partner',
                    uploaderRole: uploaderRole || 'Studio Partner'
                };
                currentData.push(newFolder);
            }

            const hasDummyEmail = !existingAccount.data.email || existingAccount.data.email.includes('dummy_');
            const targetEmail = (email && email.trim() !== '') ? email : existingAccount.data.email;
            
            let updateQuery = { $set: { uploadedData: currentData } };
            if (email && email.trim() !== '' && hasDummyEmail) updateQuery.$set.email = email;

            if (existingAccount.type === 'STUDIO') await Studio.updateOne({ mobile }, updateQuery, { strict: false });
            else await User.updateOne({ mobile }, updateQuery, { strict: false });

            sendUploadNotification(mobile, targetEmail, existingAccount.data.name || existingAccount.data.ownerName || name);
            var responseMessage = `Cloud Data appended to '${finalFolderName}' successfully!`;
        } else {
            // COMPLETELY NEW USER
            const targetEmail = (email && email.trim() !== '') ? email : `dummy_${mobile}@snevio.com`;
            
            const folderStructure = [{
                folderName: finalFolderName,
                files: subFolderName ? [] : filePaths,
                subFolders: subFolderName ? [{ name: subFolderName, files: filePaths }] : [],
                isDefault: finalFolderName === 'Snevio Photography',
                expiryDate: expiryDate,
                downloadLimit: dLimit,
                downloadCount: 0,
                imageCost: iCost,
                videoCost: vCost,
                unlockValidity: unlockValidity || '24 Hours',
                uploaderName: uploaderName || 'Snevio Partner',
                uploaderRole: uploaderRole || 'Studio Partner'
            }];

            const newUser = { mobile, password: "temp123", email: targetEmail, role: type || 'USER', location: location || "", addedBy: addedBy || "ADMIN", uploadedData: folderStructure };

            if (type === 'STUDIO') await Studio.create({ ...newUser, ownerName: name, studioName: name, isAdhaarVerified: false, adhaarNumber: "Pending" });
            else await User.create({ ...newUser, name: name });

            sendUploadNotification(mobile, targetEmail, name);
            var responseMessage = `Cloud Registration successful, data saved to '${finalFolderName}'!`;
        }

        // 🔥 FIX: RECORD UPLOAD HISTORY GUARANTEED FOR BOTH NEW AND OLD USERS
        const dateStr = new Date().toLocaleDateString('en-IN', {timeZone: 'Asia/Kolkata'}) + ' ' + new Date().toLocaleTimeString('en-IN', {timeZone: 'Asia/Kolkata', hour: '2-digit', minute:'2-digit'});
        
        // 1. Log for the Uploader (Studio or Owner)
        const uploadReport = req.body.uploadReport || null; // 🔥 NAYA: Catch Report
        if (req.user && req.user.mobile) {
            if (req.user.role === 'STUDIO') {
                await Studio.updateOne({ mobile: req.user.mobile }, { $push: { "wallet.history": { $each: [{ action: `Uploaded ${filePaths.length} files to ${mobile}`, amount: `📁 ${finalFolderName}`, date: dateStr, type: "upload", report: uploadReport }], $position: 0 } }}, { strict: false });
            } else if (req.user.role === 'ADMIN' || req.user.role === 'OWNER') {
                await Admin.updateOne({ mobile: req.user.mobile }, { $push: { "logs": { $each: [{ action: `Uploaded ${filePaths.length} files to ${mobile} (📁 ${finalFolderName})`, time: new Date() }], $position: 0 } }}, { strict: false });
            }
        }

        // 2. Log for the Receiver (Client or another Studio)
        const receiverRole = existingAccount ? existingAccount.type : (type || 'USER');
        if (receiverRole === 'STUDIO') {
            await Studio.updateOne({ mobile: mobile }, { $push: { "wallet.history": { $each: [{ action: `Received ${filePaths.length} new files`, amount: `📁 ${finalFolderName}`, date: dateStr, type: "received" }], $position: 0 } }}, { strict: false });
        } else {
            await User.updateOne({ mobile: mobile }, { $push: { "wallet.history": { $each: [{ action: `Received ${filePaths.length} new files`, amount: `📁 ${finalFolderName}`, date: dateStr, type: "received" }], $position: 0 } }}, { strict: false });
        }

        // 3. Email Notification to Uploader (WITH DETAILED REPORT)
        if (req.user && req.user.role === 'STUDIO') {
            const uploader = await Studio.findOne({ mobile: req.user.mobile });
            if (uploader && uploader.email && !uploader.email.includes('dummy_')) {
                
                const rpt = req.body.uploadReport || {};
                const failedListHtml = rpt.failed > 0 && rpt.failedNames ? 
                    `<p style="color: #c0392b; font-size: 13px; font-weight: bold;">❌ Failed Files (${rpt.failed}):<br/><span style="font-weight: normal; font-size: 11px;">${rpt.failedNames.join('<br/>')}</span></p>` : '';

                const reportRows = `
                    <strong>Total Files Attempted:</strong> ${rpt.total || 0}<br/>
                    <strong style="color:#7ee2a8;">✅ Successfully Uploaded:</strong> ${rpt.success || 0}<br/>
                    <strong style="color:#D4AF37;">🔄 Files Retried:</strong> ${rpt.retryCount || 0}<br/>
                    <strong style="color:#ff9d9d;">❌ Permanently Failed:</strong> ${rpt.failed || 0}
                    ${failedListHtml}
                `;
                snevioEmail(uploader.email, `📊 Upload Report: ${req.body.folderName || 'Project'}`, {
                    badge: 'UPLOAD REPORT',
                    title: 'Upload completed — here\u2019s the report',
                    bodyHtml: `
                        <p style="color:#e8e8ee;">Data has been successfully saved for the folder: <strong style="color:#D4AF37;">${req.body.folderName || 'Client Project'}</strong></p>
                        <p style="color:#c9c9d1;">All files are stored on permanent cloud storage — your client\u2019s memories are safe.</p>
                        ${goldInfoBoxHtml(reportRows)}`,
                    ctaText: '📊 Open Dashboard →',
                    ctaUrl: WEBSITE_URL,
                    footerNote: 'Automated upload report from Snevio Studio tools.'
                }).catch(()=>{});
            }
        }

        // ⚡ SOCKET FIRE: Client ko real-time update bhejo!
        const io = req.app.get('io');
        io.to(mobile).emit('data_updated', { message: 'Naya data aaya hai!' });

        return res.json({ success: true, message: responseMessage });
    } catch (e) {
        console.error("DB Insert Error:", e.message);
        
        // ✅ UPLOADER FAILED NOTIFICATION & HISTORY LOG
        if (req.user && req.user.role === 'STUDIO') {
            const dateStr = new Date().toLocaleDateString('en-IN', {timeZone: 'Asia/Kolkata'}) + ' ' + new Date().toLocaleTimeString('en-IN', {timeZone: 'Asia/Kolkata', hour: '2-digit', minute:'2-digit'});
            const uploader = await Studio.findOneAndUpdate({ mobile: req.user.mobile }, { $push: { "wallet.history": { $each: [{ action: `Failed Upload to ${req.body.mobile}`, amount: `❌ Error`, date: dateStr, type: "upload" }], $position: 0 } }});
            if (uploader && uploader.email && !uploader.email.includes('dummy_')) {
                snevioEmail(uploader.email, `❌ Upload Failed: ${finalFolderName || 'Data'}`, {
                    badge: 'UPLOAD FAILED',
                    title: 'Upload to client account failed',
                    bodyHtml: `
                        <p style="color:#e8e8ee;">We couldn\u2019t deliver data to <strong style="color:#D4AF37;">${req.body.mobile}</strong> for folder <strong>${finalFolderName || 'Data'}</strong>.</p>
                        ${goldInfoBoxHtml(`<span style="color:#ff9d9d;">${e.message}</span>`)}
                        <p style="color:#c9c9d1;">Please retry the upload — our team monitors these alerts.</p>`,
                    ctaText: '🔄 Open Dashboard →',
                    ctaUrl: WEBSITE_URL,
                    footerNote: 'Automated alert from Snevio Studio tools.'
                }).catch(()=>{});
            }
        }

        res.status(500).json({ success: false, message: e.message });
    }
});


// 9. Get List of Accounts
app.post('/api/auth/list-accounts', async (req, res) => {
    const { requesterRole, requesterMobile } = req.body;
    try {
        if (requesterRole === 'ADMIN' || requesterRole === 'OWNER') {
            const users = await User.find({}).lean();
            const studios = await Studio.find({}).lean();
            res.json({ success: true, data: [...users, ...studios] });
        } else if (requesterRole === 'STUDIO') {
            const cleanMobile = getCleanMobile(requesterMobile);
            const users = await User.find({ addedBy: cleanMobile }).lean();
            res.json({ success: true, data: users });
        } else {
            res.json({ success: false, message: "Unauthorized access" });
        }
    } catch (error) {
        res.status(500).json({ success: false, message: "Failed to fetch list" });
    }
});

// 10. Delete an Account
app.post('/api/auth/delete-account', authenticateToken, async (req, res) => {
    const targetMobile = getCleanMobile(req.body.targetMobile); 
    const { targetRole } = req.body; 
    try {
        if (targetRole === 'STUDIO') {
            await Studio.findOneAndDelete({ mobile: targetMobile });
        } else if (targetRole === 'ADMIN') {
            await Admin.findOneAndDelete({ mobile: targetMobile });
        } else {
            await User.findOneAndDelete({ mobile: targetMobile });
        }
        res.json({ success: true, message: "Account deleted successfully!" });
    } catch (error) {
        res.status(500).json({ success: false, message: "Failed to delete account" });
    }
});

// 11. Search Account (OPTIMIZED: Lazy Loading for Folders)
app.post('/api/auth/search-account', async (req, res) => {
    const identifier = getCleanMobile(req.body.mobile);
    const { roleFilter } = req.body; 
    
    try {
        const account = await findAccount(identifier, roleFilter);
        
        if (account && account.data) {
            // 🔥 NAYA LOGIC: Heavy data ko halka karo
            let lightweightData = { ...account.data };
            
            // Agar uploadedData hai, toh uske andar se files array hata do (Sirf length bhejo)
            if (lightweightData.uploadedData && Array.isArray(lightweightData.uploadedData)) {
                lightweightData.uploadedData = lightweightData.uploadedData.map(folder => {
                    let leanFolder = { ...folder };
                    
                    // Root files ko count me badlo
                    if (leanFolder.files) {
                        leanFolder.totalFilesCount = leanFolder.files.length;
                        // Frontend ke chalne ke liye ek dummy array bhejo
                        leanFolder.files = leanFolder.files.slice(0, 10); // Sirf pehli 10 images preview ke liye
                    }
                    
                    // Subfolders ko bhi halka karo
                    if (leanFolder.subFolders) {
                        leanFolder.subFolders = leanFolder.subFolders.map(sub => ({
                            ...sub,
                            totalFilesCount: sub.files ? sub.files.length : 0,
                            files: sub.files ? sub.files.slice(0, 5) : [] // Preview
                        }));
                    }
                    return leanFolder;
                });
            }
            
            res.json({ success: true, data: lightweightData });
        } else {
            res.json({ success: false, message: "Account not found" });
        }
    } catch (e) {
        res.status(500).json({ success: false, message: "Server Error" });
    }
});


// ==========================================
// ✅ ADMIN SPECIFIC LOGIC
// ==========================================

// 🔥 NEW: Admin Approves Studio Account & Sends Welcome Email
app.post('/api/auth/approve-studio-account', authenticateToken, async (req, res) => {
    try {
        // Sirf admin kar sakta hai
        if (req.user.role !== 'ADMIN' && req.user.role !== 'OWNER') {
            return res.json({ success: false, message: "Unauthorized Action" });
        }

        const targetMobile = getCleanMobile(req.body.mobile);
        const { isApproved } = req.body; // true ya false

        const studio = await Studio.findOne({ mobile: targetMobile });
        if (!studio) return res.json({ success: false, message: "Studio account not found." });

        studio.isAccountApproved = isApproved;
        await studio.save();

        // 📩 Send Welcome Email if Approved
        if (isApproved && studio.email && !studio.email.includes('dummy_')) {
            snevioEmail(
                studio.email,
                "👑 Your Snevio Studio Account is Approved!",
                {
                    badge: 'STUDIO PARTNER',
                    title: 'Welcome to the Black & Gold league',
                    bodyHtml: `
                        <p style="color:#e8e8ee;">Hello <strong style="color:#D4AF37;">${studio.studioName || studio.ownerName}</strong>,</p>
                        <p style="color:#c9c9d1;">Congratulations! Your studio partner account on <strong>Snevio</strong> has been reviewed and approved by our team.</p>
                        <p style="color:#c9c9d1;">You can now log in to your dashboard to manage clients, upload media to permanent cloud storage, run QR events with Face Scan, and grow your business.</p>`,
                    ctaText: '🔐 Login to Dashboard →',
                    ctaUrl: WEBSITE_URL,
                    footerNote: 'Welcome to the Snevio Network — where every frame is VIP.'
                }
            ).catch(()=>console.log("Welcome Email Failed"));
        }

        res.json({ success: true, message: isApproved ? "Studio Account Approved! Email Sent." : "Studio Account Access Revoked." });
    } catch (e) {
        console.error(e);
        res.status(500).json({ success: false, message: "Server error during approval." });
    }
});

app.post('/api/auth/update-studio-approval', async (req, res) => {
    const mobile = getCleanMobile(req.body.mobile);
    try {
        const result = await Studio.updateOne(
            { mobile }, 
            { $set: { isFeedApproved: req.body.isFeedApproved } }, 
            { strict: false }
        );
        
        if(result.modifiedCount > 0 || result.matchedCount > 0) {
            res.json({ success: true, message: req.body.isFeedApproved ? "Studio Approved for Feed!" : "Studio Feed Access Revoked!" });
        } else {
            res.json({ success: false, message: "Studio not found" });
        }
    } catch (e) { 
        res.status(500).json({ success: false, message: "Server error updating approval." }); 
    }
});

app.post('/api/auth/update-admin', async (req, res) => {
    const mobile = getCleanMobile(req.body.mobile);
    try {
        let admin;
        if (mobile === "0000000000CODEIS*@OWNER*") {
            admin = await Admin.findOne(); 
            if (!admin) admin = new Admin({ mobile: "9999999999", role: 'ADMIN' });
        } else {
            admin = await Admin.findOne({ mobile });
        }

        if (admin) {
            if(req.body.name) admin.name = req.body.name;
            if(req.body.email) admin.email = req.body.email;
            if(req.body.password) admin.password = req.body.password;
            await admin.save();
            res.json({ success: true, message: "Profile Updated Successfully" });
        } else {
            res.json({ success: false, message: "Admin not found" });
        }
    } catch (e) { 
        console.error(e);
        res.status(500).json({ success: false, message: "Server error updating profile." }); 
    }
});

app.post('/api/auth/add-subadmin', async (req, res) => {
    const { name, mobile, email, password } = req.body;
    try {
        const cleanMobile = getCleanMobile(mobile);
        const exists = await findAccount(cleanMobile);
        if (exists) return res.json({ success: false, message: "Mobile already registered!" });
        
        await Admin.create({ name, mobile: cleanMobile, email, password, role: 'ADMIN' });
        res.json({ success: true, message: "Sub-Admin created successfully." });
    } catch (e) { 
        res.status(500).json({ success: false, message: e.message }); 
    }
});

app.post('/api/auth/update-studio-profile', async (req, res) => {
    const mobile = getCleanMobile(req.body.mobile);
    try {
        const studio = await Studio.findOne({ mobile });
        if (studio) {
            if(req.body.studioName) studio.studioName = req.body.studioName;
            if(req.body.ownerName) studio.ownerName = req.body.ownerName;
            if(req.body.email) studio.email = req.body.email;
            if(req.body.password) studio.password = req.body.password;
            if(req.body.location) studio.location = req.body.location;
            await studio.save();
            res.json({ success: true, message: "Studio Profile Updated Successfully!" });
        } else {
            res.json({ success: false, message: "Studio not found" });
        }
    } catch (e) { 
        res.status(500).json({ success: false, message: "Server error updating profile." }); 
    }
});


// ==========================================
// ✅ 16. SOCIAL LINKS LOGIC 
// ==========================================

app.post('/api/auth/update-social-links', async (req, res) => {
    try {
        const { links } = req.body;
        await PlatformSetting.updateOne(
            { settingId: 'GLOBAL' }, 
            { $set: { socialLinks: links, lastUpdated: Date.now() } }, 
            { upsert: true }
        );
        res.json({ success: true, message: "Links updated successfully!" });
    } catch (e) {
        console.error(e);
        res.status(500).json({ success: false, message: "Failed to save links." });
    }
});

app.get('/api/auth/get-platform-settings', async (req, res) => {
    try {
        const settings = await PlatformSetting.findOne({ settingId: 'GLOBAL' });
        if (settings) {
            res.json({ success: true, data: settings });
        } else {
            res.json({ success: true, data: null }); 
        }
    } catch (e) {
        res.status(500).json({ success: false, message: "Failed to fetch settings." });
    }
});


// ==========================================
// ✅ 17. POLICIES LOGIC 
// ==========================================

app.post('/api/auth/update-policies', async (req, res) => {
    try {
        const { policies } = req.body;
        // Policies mein ab hum terms, privacy, shipping aur contact charo bhejenge
        await PlatformSetting.updateOne(
            { settingId: 'GLOBAL' }, 
            { 
                $set: { 
                    "policies.terms": policies.terms,
                    "policies.privacy": policies.privacy,
                    "policies.shipping": policies.shipping,
                    "policies.contact": policies.contact,
                    "policies.bestForYou": policies.bestForYou,
                    lastUpdated: Date.now() 
                } 
            }, 
            { upsert: true }
        );
        res.json({ success: true, message: "All Legal Policies updated successfully!" });
    } catch (e) {
        console.error(e);
        res.status(500).json({ success: false, message: "Failed to save policies." });
    }
});

app.post('/api/auth/update-default-pricing', async (req, res) => {
    try {
        const { imageCost, videoCost } = req.body;
        await PlatformSetting.updateOne(
            { settingId: 'GLOBAL' }, 
            { $set: { "defaultPricing.imageCost": imageCost, "defaultPricing.videoCost": videoCost, lastUpdated: Date.now() } }, 
            { upsert: true }
        );
        res.json({ success: true, message: "Global Default Pricing updated successfully!" });
    } catch (e) {
        console.error(e);
        res.status(500).json({ success: false, message: "Failed to save pricing." });
    }
});

// ==========================================
// ✅ GET SERVICES ROUTE
// ==========================================
app.get('/api/auth/get-services', async (req, res) => {
    try {
        const defaultServices = [
            "Wedding Photography", 
            "Pre-Wedding Shoot", 
            "Corporate Event", 
            "Fashion / Portfolio", 
            "Maternity Shoot",
            "Birthday Party",
            "Other Media Service"
        ];
        res.json({ success: true, services: defaultServices });
    } catch (e) {
        res.status(500).json({ success: false, message: "Failed to fetch services." });
    }
});


// ==========================================
// ✅ 18. DIRECT BOOKINGS LOGIC 
// ==========================================

app.post('/api/auth/create-booking', async (req, res) => {
    try {
        const { name, mobile, startDate, endDate, type, location, eventPlaceName } = req.body;
        
        const newBooking = await Booking.create([{ 
            name, 
            mobile, 
            startDate, 
            endDate, 
            type, 
            location, 
            eventPlaceName,
            status: 'Pending'
        }], { strict: false });

        // ⚡ SOCKET FIRE: Admin ko batao nayi booking aayi hai!
        const io = req.app.get('io');
        if (io) io.to('admin_room').emit('data_updated', { message: 'New booking received!' });

        res.json({ success: true, message: "Booking received successfully!", data: newBooking[0] });
    } catch (e) {
        console.error("Booking Error:", e);
        res.status(500).json({ success: false, message: "Failed to create booking." });
    }
});

app.get('/api/auth/get-bookings', async (req, res) => {
    try {
        const bookings = await Booking.find().sort({ createdAt: -1 }); 
        res.json({ success: true, data: bookings });
    } catch (e) {
        res.status(500).json({ success: false, message: "Failed to fetch bookings." });
    }
});

app.post('/api/auth/update-booking-status', async (req, res) => {
    try {
        const { bookingId, status, cancelReason } = req.body;
        
        let updateData = { status };
        if (status === 'Declined' && cancelReason) {
            updateData.cancelReason = cancelReason;
        } else if (status !== 'Declined') {
            updateData.cancelReason = ''; 
        }

        await Booking.findByIdAndUpdate(bookingId, updateData);
        res.json({ success: true, message: `Booking marked as ${status}!` });
    } catch (e) {
        res.status(500).json({ success: false, message: "Failed to update booking." });
    }
});


// ==========================================
// ✅ 19. COLLAB REQUESTS LOGIC 
// ==========================================

app.post('/api/auth/create-collab', async (req, res) => {
    try {
        const { name, brand, email } = req.body;
        const newCollab = await CollabRequest.create({ name, brand, email });
        res.json({ success: true, message: "Request sent successfully!", data: newCollab });
    } catch (e) {
        res.status(500).json({ success: false, message: "Failed to submit request." });
    }
});

app.get('/api/auth/get-collabs', async (req, res) => {
    try {
        const collabs = await CollabRequest.find().sort({ createdAt: -1 }); 
        res.json({ success: true, data: collabs });
    } catch (e) {
        res.status(500).json({ success: false, message: "Failed to fetch collabs." });
    }
});

app.post('/api/auth/update-collab-status', async (req, res) => {
    try {
        const { collabId, status } = req.body;
        const collab = await CollabRequest.findByIdAndUpdate(collabId, { status }, { new: true });
        
        if (collab && collab.email && status !== 'Pending') {
            const subject = status === 'Accepted' ? "Collab Request Approved!" : "Collab Request Update";
            const msg = status === 'Accepted' ? "We are excited to work with you." : "Sorry, we can't proceed right now.";
            try {
                await snevioEmail(
                    collab.email,
                    subject,
                    {
                        badge: 'COLLAB UPDATE',
                        title: status === 'Accepted' ? 'Collaboration Approved!' : 'Collaboration Update',
                        bodyHtml: `
                            <p style="color:#e8e8ee;">Hi <strong style="color:#D4AF37;">${collab.name}</strong>,</p>
                            <p style="color:#c9c9d1;">${msg}</p>
                            <p style="color:#c9c9d1;">Visit Snevio to view the latest portfolio and campaign details.</p>`,
                        ctaText: 'Visit Snevio →',
                        ctaUrl: WEBSITE_URL,
                        footerNote: 'Collaboration request from Snevio network.'
                    }
                );
            } catch(err) { console.log("Email failed for collab, but DB updated."); }
        }

        res.json({ success: true, message: `Collab marked as ${status}!` });
    } catch (e) {
        res.status(500).json({ success: false, message: "Failed to update collab." });
    }
});

// ==========================================
// ✅ 20. UPDATE DOWNLOAD COUNT LOGIC
// ==========================================
app.post('/api/auth/update-download-count', async (req, res) => {
    const mobile = getCleanMobile(req.body.mobile);
    const { folderName } = req.body;

    try {
        const account = await findAccount(mobile);
        if (!account) return res.json({ success: false, message: "Account not found" });

        let currentData = [];
        if (account.data.uploadedData) {
            if (Array.isArray(account.data.uploadedData)) {
                currentData = account.data.uploadedData;
            } else if (typeof account.data.uploadedData === 'object' && account.data.uploadedData !== null) {
                currentData = Object.values(account.data.uploadedData);
            } else if (typeof account.data.uploadedData === 'string') {
                currentData = [account.data.uploadedData];
            }
        }

        if (currentData.length > 0 && typeof currentData[0] === 'string') {
            currentData = [{ folderName: 'Legacy Uploads', files: currentData, isDefault: false }];
        }
        currentData = currentData.filter(item => typeof item === 'object' && item !== null);

        let folderIndex = currentData.findIndex(f => f.folderName === folderName);

        if (folderIndex > -1) {
            currentData[folderIndex].downloadCount = (currentData[folderIndex].downloadCount || 0) + 1;
            
            if (account.type === 'STUDIO') {
                await Studio.updateOne({ mobile }, { $set: { uploadedData: currentData } }, { strict: false });
            } else {
                await User.updateOne({ mobile }, { $set: { uploadedData: currentData } }, { strict: false });
            }
            res.json({ success: true, message: "Download count updated!" });
        } else {
            res.json({ success: false, message: "Folder not found" });
        }
    } catch (e) {
        console.error("Download Count Update Error:", e);
        res.status(500).json({ success: false, message: "Server Error" });
    }
});


// ==========================================
// 💰 MONETIZATION LOGIC (COINS, ADS & BATCH)
// ==========================================

// SINGLE File Deduct Route
app.post('/api/auth/deduct-coins', async (req, res) => {
    const mobile = getCleanMobile(req.body.mobile);
    const { amount, reason, fileUrl, expiryHours = 24 } = req.body; // 🔥 NAYA: fileUrl aur expiry time

    try {
        const account = await findAccount(mobile);
        if(!account) return res.json({ success: false, message: "Account not found" });

        let wallet = account.data.wallet || { coins: 0, history: [], unlockedFiles: [] };
        
        if (wallet.coins < parseInt(amount)) {
            return res.json({ success: false, message: "Not enough coins! Watch an Ad to earn more." });
        }

        // Deduct Coins
        wallet.coins -= parseInt(amount);

        // 🔥 FOMO 24-HOUR LOGIC: Save the unlocked file with expiry timestamp
        if (fileUrl) {
            const expiryTime = new Date();
            expiryTime.setHours(expiryTime.getHours() + parseInt(expiryHours));
            
            wallet.unlockedFiles = wallet.unlockedFiles || [];
            wallet.unlockedFiles.push({
                fileUrl: fileUrl,
                unlockTime: new Date().toISOString(),
                expiry: expiryTime.toISOString()
            });
        }

        // Add to history
        const historyEntry = {
            action: reason || "Unlocked Premium Media",
            amount: `-${amount} Coins`,
            date: new Date().toLocaleDateString(),
            type: "debit"
        };
        wallet.history = [historyEntry, ...(wallet.history || [])];

        // Safe DB Update
        if (account.type === 'STUDIO') {
            await Studio.updateOne({ mobile }, { $set: { wallet } }, { strict: false });
        } else {
            await User.updateOne({ mobile }, { $set: { wallet } }, { strict: false });
        }

        res.json({ success: true, wallet });
    } catch (e) {
        console.error("Coin Deduction Error:", e);
        res.status(500).json({ success: false, message: "Server error during purchase" });
    }
});

// ✅ BATCH MONETIZATION WITH STUDIO AUTO-TRANSFER
app.post('/api/auth/deduct-coins-batch', async (req, res) => {
    const mobile = getCleanMobile(req.body.mobile);
    const { amount, filesToUnlock, expiryDate, reason, targetStudio } = req.body; 

    try {
        const account = await findAccount(mobile);
        if(!account) return res.json({ success: false, message: "Account not found" });

        let wallet = account.data.wallet || { coins: 0, history: [], unlockedFiles: [] };
        
        // 🛡️ BACKEND SECURITY: Check active plan to prevent hacking
        const activePlan = account.data.activePlan;
        const isVIP = activePlan && activePlan.type === 'VIP' && new Date(activePlan.validUntil) > new Date();
        const isPremium = activePlan && activePlan.type === 'PREMIUM' && new Date(activePlan.validUntil) > new Date();

        let finalAmount = parseInt(amount);
        let finalExpiry = expiryDate;

        if (isVIP) {
            finalAmount = 0; // VIP pays 0 coins
            finalExpiry = 'Permanent'; // VIP gets lifetime access
        } else if (isPremium) {
            // Premium gets 90 Days expiry securely forced by backend
            finalExpiry = new Date(new Date().getTime() + 90 * 24 * 60 * 60 * 1000).toISOString();
        }

        if (finalAmount > 0 && wallet.coins < finalAmount) {
            return res.json({ success: false, message: "Not enough coins!" });
        }

        // Deduct Total Coins
        wallet.coins -= finalAmount;

        // Add all selected files to unlocked array with Expiry Date
        const newUnlocked = filesToUnlock.map(fileUrl => ({
            fileUrl,
            unlockTime: new Date().toISOString(),
            expiry: expiryDate
        }));

        wallet.unlockedFiles = [...(wallet.unlockedFiles || []), ...newUnlocked];

        const historyEntry = {
            action: reason || `Unlocked ${filesToUnlock.length} Media Files`,
            amount: `-${amount} Coins`,
            date: new Date().toLocaleDateString(),
            type: "debit"
        };
        wallet.history = [historyEntry, ...(wallet.history || [])];

        if (account.type === 'STUDIO') await Studio.updateOne({ mobile }, { $set: { wallet } }, { strict: false });
        else await User.updateOne({ mobile }, { $set: { wallet } }, { strict: false });

        // ✅ AUTO-CREDIT COINS TO STUDIO'S WALLET
        if (targetStudio && targetStudio !== 'ADMIN' && targetStudio !== 'Snevio') {
            try {
                const studio = await Studio.findOne({ studioName: targetStudio });
                if (studio) {
                    let studioWallet = studio.wallet || { coins: 0, history: [], revenue: 0 };
                    studioWallet.coins += parseInt(amount);
                    
                    const studioHistory = {
                        action: `Media Unlocked by ${account.data.name || 'User'}`,
                        amount: `+${amount} Coins`,
                        date: new Date().toLocaleDateString(),
                        type: "credit"
                    };
                    studioWallet.history = [studioHistory, ...(studioWallet.history || [])];

                    await Studio.updateOne(
                        { _id: studio._id }, 
                        { $set: { wallet: studioWallet } }, 
                        { strict: false }
                    );
                }
            } catch (err) { 
                console.log("Failed to credit studio coins"); 
            }
        }

        // ✅ EMAIL NOTIFICATION LOGIC
        const targetEmail = account.data.email;
        if (targetEmail && !targetEmail.includes('dummy_')) {
            const subject = "🔓 Media Unlocked Successfully — Snevio";
            snevioEmail(targetEmail, subject, {
                badge: 'UNLOCK CONFIRMED',
                title: 'Your premium media is unlocked',
                bodyHtml: `
                    <p style="color:#e8e8ee;">Hello <strong style="color:#D4AF37;">${account.data.name || account.data.studioName || 'User'}</strong>,</p>
                    <p style="color:#c9c9d1;">You have successfully unlocked <strong style="color:#D4AF37;">${filesToUnlock.length}</strong> premium media file(s) on Snevio.</p>
                    ${goldInfoBoxHtml(`
                        <strong>Coins Deducted:</strong> <span style="color:#D4AF37;">${amount}</span><br/>
                        <strong>Remaining Balance:</strong> <span style="color:#D4AF37;">${wallet.coins}</span><br/>
                        <strong>Access Validity:</strong> ${expiryDate === 'Permanent' ? '♾️ Permanent' : '⏳ ' + expiryDate}
                    `)}
                    <p style="color:#c9c9d1;">Your unlocked media is permanently backed up on our cloud — view, download, and share it anytime.</p>`,
                ctaText: '✨ View Unlocked Media →',
                ctaUrl: WEBSITE_URL,
                footerNote: 'Once unlocked, your media stays safe on permanent storage.'
            }).catch(e => console.log("Email failed, but unlock success"));
        }

        res.json({ success: true, wallet });
    } catch (e) {
        res.status(500).json({ success: false, message: "Server error during purchase" });
    }
});

// Add Coins when user watches an Ad
app.post('/api/auth/add-coins', async (req, res) => {
    const mobile = getCleanMobile(req.body.mobile);
    const { amount, reason } = req.body;

    try {
        const account = await findAccount(mobile);
        if(!account) return res.json({ success: false, message: "Account not found" });

        let wallet = account.data.wallet || { coins: 0, history: [] };
        
        // Add Coins
        wallet.coins += parseInt(amount);

        // Add to history
        const historyEntry = {
            action: reason || "Watched Ad Video",
            amount: `+${amount} Coin`,
            date: new Date().toLocaleDateString(),
            type: "credit"
        };
        wallet.history = [historyEntry, ...(wallet.history || [])];

        // Safe DB Update
        if (account.type === 'STUDIO') {
            await Studio.updateOne({ mobile }, { $set: { wallet } }, { strict: false });
        } else {
            await User.updateOne({ mobile }, { $set: { wallet } }, { strict: false });
        }

        res.json({ success: true, wallet });
    } catch (e) {
        console.error("Coin Addition Error:", e);
        res.status(500).json({ success: false, message: "Server error adding coins" });
    }
});

// ==========================================
// 💰 ADVANCED MONETIZATION (REAL MONEY & EVENTS)
// ==========================================

app.post('/api/auth/update-global-charges', async (req, res) => {
    try {
        // 🔥 THE FIX: Added userSubPlans to be extracted from req.body
        const { imageCost, videoCost, coinPackages, miniEvents, tutorials, userSubPlans } = req.body; 
        
        // Dynamic Update Object banayenge taaki jo data aaye sirf wahi update ho
        let updateFields = {
            lastUpdated: Date.now()
        };
        
        if (imageCost !== undefined) updateFields["defaultPricing.imageCost"] = imageCost;
        if (videoCost !== undefined) updateFields["defaultPricing.videoCost"] = videoCost;
        if (coinPackages) updateFields.coinPackages = coinPackages;
        if (miniEvents) updateFields.miniEvents = miniEvents;
        if (tutorials) updateFields.tutorials = tutorials;
        
        // 👑 THE FIX: Store User Plans in DB
        if (userSubPlans) updateFields.userSubPlans = userSubPlans;

        await PlatformSetting.updateOne(
            { settingId: 'GLOBAL' }, 
            { $set: updateFields }, 
            { upsert: true }
        );
        res.json({ success: true, message: "Global Configs, Tutorials & Subscriptions Updated!" });
    } catch (e) {
        console.error(e);
        res.status(500).json({ success: false, message: "Failed to save global charges." });
    }
});

app.post('/api/auth/purchase-coins', async (req, res) => {
    const mobile = getCleanMobile(req.body.mobile);
    const { coinsToAdd, pricePaid } = req.body;

    try {
        const account = await findAccount(mobile);
        if(!account) return res.json({ success: false, message: "Account not found" });

        let wallet = account.data.wallet || { coins: 0, history: [], claimedEvents: [] };
        
        wallet.coins += parseInt(coinsToAdd);
        const historyEntry = {
            action: `Purchased with ₹${pricePaid}`,
            amount: `+${coinsToAdd} Coins`,
            date: new Date().toLocaleDateString(),
            type: "credit"
        };
        wallet.history = [historyEntry, ...(wallet.history || [])];

        if (account.type === 'STUDIO') await Studio.updateOne({ mobile }, { $set: { wallet } }, { strict: false });
        else await User.updateOne({ mobile }, { $set: { wallet } }, { strict: false });
        
        res.json({ success: true, wallet, message: "Payment Successful! Coins Added." });
    } catch (e) {
        console.error("Purchase Error:", e);
        res.status(500).json({ success: false, message: "Server error during purchase" });
    }
});

app.post('/api/auth/claim-event', async (req, res) => {
    const mobile = getCleanMobile(req.body.mobile);
    const { eventId, rewardCoins, eventTitle } = req.body;

    try {
        const account = await findAccount(mobile);
        if(!account) return res.json({ success: false, message: "Account not found" });

        let wallet = account.data.wallet || { coins: 0, history: [], claimedEvents: [] };
        
        if (!wallet.claimedEvents) wallet.claimedEvents = [];
        
        if (wallet.claimedEvents.includes(eventId)) {
            return res.json({ success: false, message: "You have already claimed this reward!" });
        }

        wallet.coins += parseInt(rewardCoins);
        wallet.claimedEvents.push(eventId); 

        const historyEntry = {
            action: `Completed: ${eventTitle}`,
            amount: `+${rewardCoins} Coins`,
            date: new Date().toLocaleDateString(),
            type: "credit"
        };
        wallet.history = [historyEntry, ...(wallet.history || [])];

        if (account.type === 'STUDIO') await Studio.updateOne({ mobile }, { $set: { wallet } }, { strict: false });
        else await User.updateOne({ mobile }, { $set: { wallet } }, { strict: false });
        
        res.json({ success: true, wallet, message: `Reward Claimed! +${rewardCoins} Coins` });
    } catch (e) {
        console.error("Event Claim Error:", e);
        res.status(500).json({ success: false, message: "Server error claiming event" });
    }
});

// ==========================================
// 💸 30.5 INSTAMOJO PAYMENT GATEWAY LOGIC
// ==========================================

// 🔗 1. Generate Payment Link (Smart Router)
app.post('/api/auth/create-payment', authenticateToken, async (req, res) => {
    try {
        const { amount, purpose, buyer_name, email, phone, itemType, itemValue } = req.body;

        // 🔥 DEBUG: Payload check karein
        console.log("PAYMENT PAYLOAD:", { amount, purpose, email, phone });

        let webhookUrl = 'https://sandn-cinema.onrender.com/api/auth/payment-webhook';
        if (itemType && itemValue) {
            webhookUrl = `${webhookUrl}?itemType=${itemType}&itemValue=${itemValue}`;
            // 👈 NAYA: Plan type ko webhook URL me bhejna zaroori hai
            if (req.body.planType) webhookUrl += `&planType=${req.body.planType}`; 
        }

        const payload = {
            purpose: purpose || "Buy Coins", 
            amount: amount,
            buyer_name: buyer_name || req.user.name || 'Snevio User',
            email: email || 'dummy@snevio.com', 
            phone: phone || req.user.mobile,
            redirect_url: 'https://snevio.com/payment-success', // या आपका जो भी फ्रंटएंड URL है 
            webhook: webhookUrl, 
            allow_repeated_payments: false
        };

        const response = await axios.post(`https://www.instamojo.com/api/1.1/payment-requests/`, payload, {
            headers: {
                'X-Api-Key': process.env.INSTAMOJO_API_KEY,
                'X-Auth-Token': process.env.INSTAMOJO_AUTH_TOKEN,
                'Content-Type': 'application/json'
            }
        });

        console.log("INSTAMOJO SUCCESS RESPONSE:", response.data); // 🔥 SUCCESS RESPONSE DEKHEIN
        res.json({ success: true, paymentUrl: response.data.payment_request.longurl });

    } catch (error) {
        // 🔥 DEBUG: Yahan asli error pakda jayega
        if (error.response) {
            console.error("INSTAMOJO ERROR RESPONSE DATA:", error.response.data);
            console.error("STATUS CODE:", error.response.status);
        } else {
            console.error("AXIOS ERROR:", error.message);
        }
        res.status(500).json({ success: false, message: "Payment Gateway Error." });
    }
});

// 🔔 2. Webhook (Background Listener - Handles Both Coins & Bookings)
app.post('/api/auth/payment-webhook', async (req, res) => {
    try {
        const data = req.body;
        const itemType = req.query.itemType || 'COINS'; 
        const itemValue = req.query.itemValue; // Booking ID aayegi yaha

        console.log(`🔔 Webhook Hit -> Type: ${itemType}, Status: ${data.status}`);

        if (data.status === 'Credit') {
            const amount = parseInt(data.amount);
            const buyerPhone = getCleanMobile(data.buyer_phone);

            // 🎯 SCENARIO A: Booking Advance Payment
            if (itemType === 'BOOKING' && itemValue) {
                let booking = await Booking.findById(itemValue);
                if (booking && booking.status !== 'Confirmed') {
                    booking.advancePaid = true;
                    if(booking.proposal) booking.proposal.isAccepted = true;
                    booking.status = 'Confirmed';
                    await booking.save();

                    // Studio ki Income (Revenue) update karo
                    if (booking.providerTarget && booking.providerTarget !== 'ADMIN') {
                        const studio = await Studio.findOne({ studioName: booking.providerTarget });
                        if (studio) {
                            let studioWallet = studio.wallet || { coins: 0, history: [], revenue: 0 };
                            studioWallet.revenue = (studioWallet.revenue || 0) + amount;
                            studioWallet.history.unshift({
                                action: `Advance Received: ${booking.name}`,
                                amount: `+₹${amount}`,
                                date: new Date().toLocaleDateString('en-IN', {timeZone: 'Asia/Kolkata'}),
                                type: "credit"
                            });
                            await Studio.updateOne({ _id: studio._id }, { $set: { wallet: studioWallet } }, { strict: false });
                        }
                    }
                    console.log(`✅ Booking Confirmed for ${buyerPhone}! Advance: ₹${amount}`);
                }
            }
            // 🚀 SCENARIO C: Studio Plan Auto-Upgrade
            else if (itemType === 'PLAN_UPGRADE' && itemValue) {
                const [planName, planGB] = itemValue.split('|'); // e.g., "Elite Plan|500"
                const studio = await Studio.findOne({ mobile: buyerPhone });
                if (studio) {
                    let wallet = studio.wallet || { coins: 0, history: [], revenue: 0 };
                    wallet.history.unshift({
                        action: `Upgraded to ${planName} (${planGB}GB)`,
                        amount: `-₹${amount}`,
                        date: new Date().toLocaleDateString('en-IN', {timeZone: 'Asia/Kolkata'}),
                        type: "debit"
                    });
                    
                    await Studio.updateOne(
                        { _id: studio._id }, 
                        { $set: { storagePlan: planName, allocatedStorageGB: parseInt(planGB), wallet: wallet } }, 
                        { strict: false }
                    );
                    console.log(`✅ Studio ${buyerPhone} Auto-Upgraded to ${planName}!`);
                }
            }
            // 👑 SCENARIO D: User App Subscription (VIP/Premium)
            else if (itemType === 'SUBSCRIPTION' && itemValue) {
                const planId = itemValue;
                
                // ✅ DATABASE SE PLAN DETAILS FETCH KAREIN
                const planDetails = await SubscriptionPlan.findById(planId);
                const planName = planDetails ? planDetails.planName : "Snevio Premium";
                const planType = planDetails ? planDetails.type : (req.query.planType || 'PREMIUM');
                
                const account = await findAccount(buyerPhone);
                if (account) {
                    const validUntil = new Date();
                    validUntil.setDate(validUntil.getDate() + 30); // 30 Days validity

                    const activePlan = {
                        id: planId,
                        planName: planName, 
                        type: planType.toUpperCase(),
                        purchasedAt: new Date(),
                        validUntil: validUntil
                    };

                    let wallet = account.data.wallet || { coins: 0, history: [] };
                    wallet.history.unshift({
                        action: `Subscribed to ${planName}`,
                        amount: `-₹${amount}`,
                        date: new Date().toLocaleDateString('en-IN', {timeZone: 'Asia/Kolkata'}),
                        type: "debit"
                    });

                    if (account.type === 'STUDIO') 
                        await Studio.updateOne({ mobile: buyerPhone }, { $set: { activePlan: activePlan, wallet: wallet } }, { strict: false });
                    else 
                        await User.updateOne({ mobile: buyerPhone }, { $set: { activePlan: activePlan, wallet: wallet } }, { strict: false });
                    
                    console.log(`👑 User ${buyerPhone} Subscribed to ${planName}!`);
                }
            }
            // 🪙 SCENARIO B: Normal Coin Purchase
            else {
                const account = await findAccount(buyerPhone);
                if (account) {
                    let wallet = account.data.wallet || { coins: 0, history: [] };
                    wallet.coins += amount;
                    wallet.history.unshift({
                        action: `Purchased via Instamojo`,
                        amount: `+${amount} Coins`,
                        date: new Date().toLocaleDateString('en-IN', {timeZone: 'Asia/Kolkata'}),
                        type: "credit"
                    });

                    if (account.type === 'STUDIO') await Studio.updateOne({ mobile: buyerPhone }, { $set: { wallet } }, { strict: false });
                    else await User.updateOne({ mobile: buyerPhone }, { $set: { wallet } }, { strict: false });
                    
                    console.log(`🎉 Added ${amount} Coins to ${buyerPhone}`);
                }
            }
        }

        res.status(200).send('Webhook Received'); 
    } catch (error) {
        console.error("Webhook Logic Error:", error);
        res.status(500).send('Error');
    }
});

// ==========================================
// 🗑️ ADVANCED DELETE LOGIC (Folder, Sub-Folder, or Specific File)
// ==========================================
app.post('/api/auth/delete-specific-data', async (req, res) => {
    const mobile = getCleanMobile(req.body.mobile);
    const { folderName, subFolderName, fileUrl } = req.body;

    try {
        const account = await findAccount(mobile);
        if (!account) return res.json({ success: false, message: "Account not found" });

        let currentData = [];
        if (account.data.uploadedData) {
            currentData = Array.isArray(account.data.uploadedData) ? account.data.uploadedData : Object.values(account.data.uploadedData);
        }

        let folderIndex = currentData.findIndex(f => f.folderName === folderName);
        
        if (folderIndex > -1) {
            if (fileUrl) {
                if (subFolderName) {
                    let subIndex = currentData[folderIndex].subFolders.findIndex(sf => sf.name === subFolderName);
                    if (subIndex > -1) {
                        currentData[folderIndex].subFolders[subIndex].files = currentData[folderIndex].subFolders[subIndex].files.filter(url => url !== fileUrl);
                    }
                } else {
                    currentData[folderIndex].files = currentData[folderIndex].files.filter(url => url !== fileUrl);
                }
            } else if (subFolderName) {
                if (currentData[folderIndex].subFolders) {
                    currentData[folderIndex].subFolders = currentData[folderIndex].subFolders.filter(sf => sf.name !== subFolderName);
                }
            } else {
                currentData = currentData.filter(f => f.folderName !== folderName);
            }
        }

        if (account.type === 'STUDIO') {
            await Studio.updateOne({ mobile }, { $set: { uploadedData: currentData } }, { strict: false });
        } else {
            await User.updateOne({ mobile }, { $set: { uploadedData: currentData } }, { strict: false });
        }

        res.json({ success: true, message: "Data deleted successfully!", updatedData: currentData });
    } catch (e) {
        console.error("Delete Data Error:", e);
        res.status(500).json({ success: false, message: "Server Error deleting data." });
    }
});

// ==========================================
// ✅ 21. MANAGE SERVICES LOGIC (NEW APP FEATURES)
// ==========================================
app.post('/api/auth/add-service', async (req, res) => {
    try {
        let serviceData = { ...req.body };
        if (serviceData.startingPrice) {
            let discount = serviceData.discountPercentage || 0;
            serviceData.finalPrice = serviceData.startingPrice - ((serviceData.startingPrice * discount) / 100);
        }

        const newService = await Service.create(serviceData);
        res.json({ success: true, message: "Service added successfully to App!", data: newService });
    } catch (e) {
        console.error("Add Service Error:", e);
        res.status(500).json({ success: false, message: "Failed to add service." });
    }
});

app.get('/api/auth/get-available-services', async (req, res) => {
    try {
        const services = await Service.find().sort({ createdAt: -1 });
        res.json({ success: true, data: services });
    } catch (e) {
        res.status(500).json({ success: false, message: "Failed to fetch services." });
    }
});

app.post('/api/auth/delete-service', async (req, res) => {
    try {
        await Service.findByIdAndDelete(req.body.id);
        res.json({ success: true, message: "Service removed from App successfully!" });
    } catch (e) {
        res.status(500).json({ success: false, message: "Failed to delete service." });
    }
});

app.post('/api/auth/update-service', async (req, res) => {
    try {
        const { id, ...updateData } = req.body || {};
        if (!id || !mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ success: false, message: "Invalid service id." });
        }

        // Strip undefined/nulls so a partial update never wipes stored fields,
        // and the cover imageUrl is only touched when the client sends one.
        Object.keys(updateData).forEach(k => { if (updateData[k] === undefined) delete updateData[k]; });

        if (updateData.startingPrice !== undefined || updateData.discountPercentage !== undefined) {
             const existingService = await Service.findById(id);
             if (!existingService) {
                 return res.status(404).json({ success: false, message: "Service not found — it may have been deleted." });
             }
             const price = updateData.startingPrice !== undefined ? Number(updateData.startingPrice) : existingService.startingPrice;
             const discount = updateData.discountPercentage !== undefined ? Number(updateData.discountPercentage) || 0 : (existingService.discountPercentage || 0);
             updateData.finalPrice = price - ((price * discount) / 100);
        }

        const updatedService = await Service.findByIdAndUpdate(id, updateData, { new: true });
        if (updatedService) {
            res.json({ success: true, message: "Service updated successfully!", data: updatedService });
        } else {
            res.json({ success: false, message: "Service not found." });
        }
    } catch (e) {
        console.error("Update Service Error:", { message: e?.message, stack: e?.stack, id: req.body?.id });
        res.status(500).json({ success: false, message: `Failed to update service: ${String(e?.message || 'unknown').slice(0, 150)}` });
    }
});

app.post('/api/auth/apply-service-discount', async (req, res) => {
    try {
        const { serviceId, discountPercentage, offerText } = req.body;
        const service = await Service.findById(serviceId);
        if (!service) return res.json({ success: false, message: "Service not found" });

        const discount = Number(discountPercentage) || 0;
        service.discountPercentage = discount;
        service.offerText = offerText || '';
        service.finalPrice = service.startingPrice - ((service.startingPrice * discount) / 100);
        
        await service.save();
        res.json({ success: true, message: "Discount/Offer applied successfully!", data: service });
    } catch (e) {
        console.error("Apply Discount Error:", e);
        res.status(500).json({ success: false, message: "Failed to apply discount." });
    }
});

app.post('/api/auth/get-user-services', async (req, res) => {
    try {
        const mobile = getCleanMobile(req.body.mobile);
        const userBookings = await Booking.find({ mobile: mobile }).sort({ createdAt: -1 });
        res.json({ success: true, data: userBookings });
    } catch (e) {
        res.status(500).json({ success: false, message: "Failed to fetch user bookings." });
    }
});

// ==========================================
// ✅ 22. CART CHECKOUT & EMERGENCY BOOKING
// ==========================================

// Process Cart Checkout
app.post('/api/auth/checkout-cart', async (req, res) => {
    try {
        const { mobile, items } = req.body;
        const account = await findAccount(mobile);
        if (!account) return res.json({ success: false, message: "Account not found" });

        let totalAmount = items.reduce((acc, item) => acc + (item.startingPrice || 0), 0);
        const itemTitles = items.map(i => i.title).join(", ");

        const newBooking = await Booking.create({
            name: account.data.name || account.data.ownerName,
            mobile: mobile,
            email: account.data.email, 
            type: `Cart Order: ${itemTitles}`,
            amount: totalAmount,
            cartItems: items,
            status: 'Pending',
            providerTarget: items[0].addedBy || 'ADMIN' 
        });

        res.json({ success: true, message: "Cart checkout successful!", data: newBooking });
    } catch (e) {
        console.error("Cart Checkout Error:", e);
        res.status(500).json({ success: false, message: "Failed to process checkout." });
    }
});

// Process Emergency Booking
app.post('/api/auth/emergency-booking', async (req, res) => {
    try {
        const { mobile, reason, location, lat, long } = req.body; 
        const account = await findAccount(mobile);
        if (!account) return res.json({ success: false, message: "Account not found" });

        // 👑 VIP Check for Backend
        const activePlan = account.data.activePlan;
        const isVIP = activePlan && activePlan.type === 'VIP' && new Date(activePlan.validUntil) > new Date();
        const emergencyCost = isVIP ? 0 : 50;

        let wallet = account.data.wallet || { coins: 0, history: [] };
        
        if (wallet.coins < emergencyCost) {
            return res.json({ success: false, message: "Not enough coins for emergency booking." });
        }

        if (emergencyCost > 0) {
            wallet.coins -= emergencyCost;
            const historyEntry = {
                action: "Emergency Booking Call",
                amount: `-${emergencyCost} Coins`,
                date: new Date().toLocaleDateString('en-IN', {timeZone: 'Asia/Kolkata'}),
                type: "debit"
            };
            wallet.history = [historyEntry, ...(wallet.history || [])];
        }

        if (account.type === 'STUDIO') {
            await Studio.updateOne({ mobile }, { $set: { wallet } }, { strict: false });
        } else {
            await User.updateOne({ mobile }, { $set: { wallet } }, { strict: false });
        }

        const emergencyBooking = await Booking.create({
            name: account.data.name || account.data.ownerName,
            mobile: mobile,
            email: account.data.email,
            type: "🚨 EMERGENCY BOOKING",
            location: location,
            liveLocation: { lat, long }, 
            reason: reason,
            isEmergency: true,
            status: 'Pending',
            amount: 0, 
            providerTarget: 'ADMIN' 
        });
        
        snevioEmail(
            process.env.ADMIN_EMAIL || process.env.EMAIL_USER,
            "🚨 EMERGENCY BOOKING RECEIVED — Snevio",
            {
                badge: 'EMERGENCY',
                title: 'Immediate attention required',
                bodyHtml: `
                    <p style="color:#ff6b6b;font-weight:bold;">A client has raised an emergency booking request.</p>
                    ${goldInfoBoxHtml(`
                        <strong>Client:</strong> ${emergencyBooking.name} (${mobile})<br/>
                        <strong>Location:</strong> ${location}<br/>
                        <strong>Reason:</strong> ${reason}
                    `)}`,
                ctaText: 'Open Admin Dashboard →',
                ctaUrl: WEBSITE_URL,
                footerNote: 'Automated emergency alert from Snevio.'
            }
        ).catch(() => console.log("Admin Emergency Email failed"));

        // ⚡ SOCKET FIRE: Admin ko EMERGENCY alert bhejo!
        const io = req.app.get('io');
        if (io) io.to('admin_room').emit('data_updated', { message: '🚨 EMERGENCY BOOKING!' });

        res.json({ success: true, message: "Emergency call initiated!", wallet, data: emergencyBooking });
    } catch (e) {
        console.error("Emergency Booking Error:", e);
        res.status(500).json({ success: false, message: "Failed to process emergency booking." });
    }
});

// ==========================================
// ✅ 23. ADVANCED PROPOSAL SYSTEM (WITH PAYMENT ROUTING)
// ==========================================

// 📩 Admin Sends Proposal to User
app.post('/api/auth/send-proposal', async (req, res) => {
    try {
        const { bookingId, totalPrice, advanceAmount, deliverables, terms, expiryHours } = req.body;
        
        let booking = await Booking.findById(bookingId);
        if(!booking) return res.json({ success: false, message: "Booking not found." });

        const expiryTime = new Date();
        expiryTime.setHours(expiryTime.getHours() + parseInt(expiryHours));

        booking.proposal = {
            deliverables,
            totalPrice: parseInt(totalPrice),
            advanceAmount: parseInt(advanceAmount),
            terms,
            expiryTime,
            isAccepted: false
        };
        booking.status = 'Pending Payment'; 
        await booking.save();

        if (booking.email && !booking.email.includes('dummy_')) {
            snevioEmail(booking.email, "👑 Your Custom Snevio Proposal", {
                badge: 'CUSTOM PROPOSAL',
                title: 'A proposal crafted for you',
                bodyHtml: `
                    <p style="color:#e8e8ee;">Hello <strong style="color:#D4AF37;">${booking.name}</strong>,</p>
                    <p style="color:#c9c9d1;">We have reviewed your request for <strong style="color:#ffffff;">${booking.type}</strong> and prepared a customised Black &amp; Gold proposal just for you.</p>
                    ${goldInfoBoxHtml(`
                        <strong>Total Estimated Cost:</strong> <span style="color:#D4AF37;font-size:17px;">₹${totalPrice}</span><br/>
                        <strong>Advance Required (To Book):</strong> <span style="color:#D4AF37;">₹${advanceAmount}</span><br/>
                        <span style="color:#8a8a95;font-size:12px;">⏳ This proposal expires on ${expiryTime.toLocaleString()}</span>
                    `)}
                    <p style="color:#c9c9d1;">Review the details and secure your date with the advance payment.</p>`,
                ctaText: '✨ View Details & Pay Advance →',
                ctaUrl: WEBSITE_URL,
                footerNote: 'Thank you for choosing Snevio for your special moments.'
            }).catch(()=>console.log("Proposal Email Failed"));
        }

        res.json({ success: true, message: "Proposal sent successfully to user!", data: booking });
    } catch (e) {
        console.error("Proposal Error:", e);
        res.status(500).json({ success: false, message: "Failed to send proposal." });
    }
});

// 💳 User Accepts Proposal & Pays Advance 
app.post('/api/auth/accept-proposal', async (req, res) => {
    try {
        const { bookingId } = req.body;
        let booking = await Booking.findById(bookingId);
        if(!booking) return res.json({ success: false, message: "Booking not found." });

        if (new Date() > new Date(booking.proposal.expiryTime)) {
            booking.status = 'Declined';
            await booking.save();
            return res.json({ success: false, message: "Proposal has expired. Please contact support." });
        }

        // Simulating that user successfully paid the advance
        booking.advancePaid = true;
        booking.proposal.isAccepted = true;
        booking.status = 'Confirmed';
        await booking.save();

        // ✅ AUTO-CREDIT PAYMENT TO STUDIO'S WALLET (INCOME)
        if (booking.providerTarget && booking.providerTarget !== 'ADMIN') {
            try {
                // Find the Studio using the providerTarget (which stores addedBy / studioName)
                const studio = await Studio.findOne({ studioName: booking.providerTarget });
                if (studio) {
                    let studioWallet = studio.wallet || { coins: 0, history: [], revenue: 0 };
                    
                    // Add Rupees to Studio Revenue
                    studioWallet.revenue = (studioWallet.revenue || 0) + booking.proposal.advanceAmount;

                    // Add to Studio's Transaction History
                    const historyEntry = {
                        action: `Advance Received: ${booking.name}`,
                        amount: `+₹${booking.proposal.advanceAmount}`,
                        date: new Date().toLocaleDateString(),
                        type: "credit"
                    };
                    studioWallet.history = [historyEntry, ...(studioWallet.history || [])];

                    // Save Studio Wallet
                    await Studio.updateOne(
                        { _id: studio._id }, 
                        { $set: { wallet: studioWallet } }, 
                        { strict: false }
                    );
                    console.log(`💰 Added ₹${booking.proposal.advanceAmount} to ${studio.studioName}'s account.`);
                }
            } catch (err) {
                console.error("Failed to update studio income:", err);
            }
        }

        // 📩 Send Confirmation Email
        if (booking.email && !booking.email.includes('dummy_')) {
            snevioEmail(booking.email, "✅ Booking Confirmed — Snevio", {
                badge: 'BOOKING CONFIRMED',
                title: 'You\u2019re officially booked',
                bodyHtml: `
                    <p style="color:#e8e8ee;">Hello <strong style="color:#D4AF37;">${booking.name}</strong>,</p>
                    <p style="color:#c9c9d1;">We have successfully received your advance payment of <strong style="color:#D4AF37;">₹${booking.proposal.advanceAmount}</strong>.</p>
                    <p style="color:#c9c9d1;">Your booking for <strong style="color:#ffffff;">${booking.type}</strong> is officially confirmed — celebration mode: activated. ✨</p>
                    ${goldInfoBoxHtml(`<strong>Advance Received:</strong> ₹${booking.proposal.advanceAmount}<br/><strong>Status:</strong> Confirmed`)}
                    <p style="color:#c9c9d1;">Our team will get in touch shortly to coordinate the final details.</p>`,
                ctaText: '📋 View Booking History →',
                ctaUrl: WEBSITE_URL,
                footerNote: 'Thank you for trusting Snevio with your moments.'
            }).catch(()=>console.log("Confirmation Email Failed"));
        }

        res.json({ success: true, message: "Advance Paid! Booking Officially Confirmed.", data: booking });
    } catch (e) {
        console.error("Accept Proposal Error:", e);
        res.status(500).json({ success: false, message: "Failed to confirm booking." });
    }
});

// ==========================================
// ✅ 24. PUBLIC FEED MANAGEMENT (TRENDING / VIRAL)
// ==========================================

// Create a dedicated Database Model for Public Feed
const feedPostSchema = new mongoose.Schema({
    studioMobile: String,
    studioName: String,
    file: String, // Cloudinary URL
    fileType: String, // image or video
    description: String,
    feedCategory: String, // 'trending' or 'viral'
    price: Number,
    expiryDate: Date, // ✅ FOMO Feature Added
    views: { type: Number, default: 0 }, // ✅ Analytics Added
    createdAt: { type: Date, default: Date.now }
});
const FeedPost = mongoose.models.FeedPost || mongoose.model('FeedPost', feedPostSchema);

// Upload a new post to the Feed (From Studio Dashboard)
app.post('/api/auth/upload-feed-post', authenticateToken, async (req, res) => {
    try {
        const { mobile, studioName, fileUrls, description, feedCategory, price, expiryHours } = req.body;
        
        // 1. SMART ROUTER UPDATE: Assume feed media is approx 10MB (0.01GB)
        const estimatedFeedSize = 0.01 * (fileUrls ? fileUrls.length : 1);
        const activeCloud = await getOrUpdateActiveStorage(estimatedFeedSize);
        activeCloud.usedStorageGB = parseFloat((activeCloud.usedStorageGB + estimatedFeedSize).toFixed(4));
        await activeCloud.save();
        
        let expiryDate = null;
        if (expiryHours && parseInt(expiryHours) > 0) {
            expiryDate = new Date();
            expiryDate.setHours(expiryDate.getHours() + parseInt(expiryHours));
        }

        const posts = fileUrls.map(url => ({
            studioMobile: mobile,
            studioName: studioName || 'Featured Studio',
            file: url,
            fileType: url.match(/\.(mp4|mov|avi|wmv|webm)$/i) ? 'video' : 'image',
            description: description || 'Check out this amazing shot!',
            feedCategory: feedCategory || 'trending',
            price: Number(price) || 5000,
            expiryDate: expiryDate
        }));

        await FeedPost.insertMany(posts);

        // ✅ BLAST NOTIFICATION TO ALL USERS (Background process)
        User.find({ role: 'USER' }).select('email').then(users => {
            const emails = users.filter(u => u.email && !u.email.includes('dummy_')).map(u => u.email);
            if(emails.length > 0) {
                const subject = `🔥 Trending Drop: ${studioName || 'a Top Studio'} just went viral!`;
                const htmlContent = renderSnevioEmail({
                    badge: 'TRENDING NOW',
                    title: 'Fresh from the Snevio feed',
                    bodyHtml: `
                        <p style="color:#e8e8ee;">A top studio just dropped a new amazing shot.</p>
                        <p style="color:#D4AF37;font-style:italic;">"${description}"</p>
                        <p style="color:#c9c9d1;">Be the first to like, share, and save this frame to your Snevio Photography.</p>`,
                    ctaText: '✨ Check it out Now →',
                    ctaUrl: WEBSITE_URL,
                    footerNote: 'You\u2019re receiving this because you\u2019re a Snevio member.'
                });
                emails.forEach(email => sendBrevoEmail(email, subject, htmlContent).catch(()=>{}));
            }
        });

        res.json({ success: true, message: "Successfully published to Public Feed! 🌟" });
    } catch (err) {
        console.error("Feed Upload Error:", err);
        res.status(500).json({ success: false, message: "Server error publishing feed." });
    }
});

// Fetch Public Feed (For Landing Page)
app.get('/api/auth/get-public-feed', async (req, res) => {
    try {
        const { category } = req.query; // 'trending' or 'viral'
        let query = {};
        if (category) query.feedCategory = category;

        // Auto-delete expired posts before fetching
        await FeedPost.deleteMany({ expiryDate: { $lt: new Date() } });

        const posts = await FeedPost.find(query).sort({ createdAt: -1 });
        res.json({ success: true, data: posts });
    } catch (err) {
        res.status(500).json({ success: false, message: "Failed to fetch feed." });
    }
});

// ✅ UPDATE POST VIEWS ROUTE (For Analytics)
app.post('/api/auth/view-feed-post', async (req, res) => {
    try {
        const { postId } = req.body;
        await FeedPost.findByIdAndUpdate(postId, { $inc: { views: 1 } });
        res.json({ success: true });
    } catch (e) {
        res.json({ success: false });
    }
});

// Safe publicProfile merger: older studios without the field get clean defaults, never crash
const getSafePublicProfile = (raw) => {
    const r = (raw && typeof raw === 'object') ? raw : {};
    const social = (r.socialLinks && typeof r.socialLinks === 'object') ? r.socialLinks : {};
    const vis = (r.visibility && typeof r.visibility === 'object') ? r.visibility : {};
    return {
        tagline: typeof r.tagline === 'string' ? r.tagline : '',
        bio: typeof r.bio === 'string' ? r.bio : '',
        coverImage: typeof r.coverImage === 'string' ? r.coverImage : '',
        logoUrl: typeof r.logoUrl === 'string' ? r.logoUrl : '',
        city: typeof r.city === 'string' ? r.city : '',
        mapsUrl: typeof r.mapsUrl === 'string' ? r.mapsUrl : '',
        whatsappNumber: typeof r.whatsappNumber === 'string' ? r.whatsappNumber : '',
        socialLinks: {
            instagram: typeof social.instagram === 'string' ? social.instagram : '',
            youtube: typeof social.youtube === 'string' ? social.youtube : '',
            website: typeof social.website === 'string' ? social.website : '',
            externalPortfolio: typeof social.externalPortfolio === 'string' ? social.externalPortfolio : ''
        },
        services: Array.isArray(r.services) ? r.services.filter(s => s && typeof s === 'object').slice(0, 30).map(s => ({ title: String(s.title || ''), price: String(s.price || '') })) : [],
        portfolioImages: Array.isArray(r.portfolioImages) ? r.portfolioImages.filter(u => typeof u === 'string' && u.trim()).slice(0, 12) : [],
        posts: Array.isArray(r.posts) ? r.posts.filter(p => p && typeof p === 'object' && String(p.text || '').trim()).slice(0, 30).map(p => ({
            id: String(p.id || ''),
            text: String(p.text || '').slice(0, 300),
            date: String(p.date || ''),
            createdAt: p.createdAt || new Date()
        })) : [],
        visibility: {
            showBio: vis.showBio !== false,
            showActivity: vis.showActivity !== false,
            showPortfolio: vis.showPortfolio !== false,
            showServices: vis.showServices !== false,
            showContactButtons: vis.showContactButtons !== false,
            showSocialLinks: vis.showSocialLinks !== false
        }
    };
};

// ==========================================
// 🌐 24.5 STUDIO MINI-WEBSITE API (THE TRAP)
// ==========================================
app.get('/api/auth/studio-page/:studioName', async (req, res) => {
    try {
        // 1. URL se Studio ka naam nikalo — leading/trailing hyphens/spaces strip karo
        const rawParam = decodeURIComponent(req.params.studioName);
        const searchName = rawParam.replace(/-/g, ' ').replace(/^\s+|\s+$/g, '').replace(/\s+/g, ' ');
        if (!searchName) {
            return res.json({ success: false, message: "Studio not found! Make sure the link is correct." });
        }
        const escapedName = searchName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const nameRegex = new RegExp(`^\\s*${escapedName}\\s*$`, 'i');

        // 2. Database me Studio ko dhundo (trailing spaces in DB names also match)
        const studio = await Studio.findOne({ 
            $or: [ 
                { studioName: nameRegex }, 
                { ownerName: nameRegex } 
            ] 
        }).select('studioName ownerName location email portfolioUrl profileImage isFeedApproved mobile publicProfile');

        if (!studio) {
            return res.json({ success: false, message: "Studio not found! Make sure the link is correct." });
        }

        // 3. Agar studio mil gaya, toh uski saari Public Feed posts nikal lo
        const posts = await FeedPost.find({ studioMobile: studio.mobile }).sort({ createdAt: -1 });

        res.json({ 
            success: true, 
            studio: {
                studioName: studio.studioName || studio.ownerName,
                location: (typeof studio.location === 'string' && studio.location) ? studio.location : '',
                email: studio.email,
                profileImage: studio.profileImage,
                isVerified: studio.isFeedApproved,
                publicProfile: getSafePublicProfile(studio.publicProfile)
            },
            posts: posts 
        });
    } catch (err) {
        console.error("Studio Page Error:", err);
        res.status(500).json({ success: false, message: "Server Error loading studio profile." });
    }
});

// ==========================================
// 🌐 24.6 STUDIO PUBLIC PROFILE — SAVE (Mini-Website Manager)
// ==========================================
const ppCleanStr = (v, max = 1000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

app.put('/api/studio/public-profile', authenticateToken, async (req, res) => {
    try {
        const rawId = req.user.mobile || req.user.email || '';
        const cleanId = getCleanMobile(rawId);
        const studioQuery = rawId.includes('@')
            ? { email: cleanId.toLowerCase() }
            : { mobile: { $in: Array.from(new Set([rawId, cleanId].filter(Boolean))) } };
        const studio = await Studio.findOne(studioQuery);
        if (!studio) return res.json({ success: false, message: 'Studio account not found' });

        const incoming = (req.body && (req.body.publicProfile || req.body)) || {};
        const socialIn = incoming.socialLinks || {};
        const visIn = incoming.visibility || {};
        const servicesIn = Array.isArray(incoming.services) ? incoming.services : [];
        const portfolioIn = Array.isArray(incoming.portfolioImages) ? incoming.portfolioImages : [];

        studio.publicProfile = {
            tagline: ppCleanStr(incoming.tagline, 160),
            bio: ppCleanStr(incoming.bio, 1500),
            coverImage: ppCleanStr(incoming.coverImage, 1000),
            logoUrl: ppCleanStr(incoming.logoUrl, 1000),
            city: ppCleanStr(incoming.city, 120),
            mapsUrl: ppCleanStr(incoming.mapsUrl, 1000),
            whatsappNumber: ppCleanStr(incoming.whatsappNumber, 20),
            socialLinks: {
                instagram: ppCleanStr(socialIn.instagram, 500),
                youtube: ppCleanStr(socialIn.youtube, 500),
                website: ppCleanStr(socialIn.website, 500),
                externalPortfolio: ppCleanStr(socialIn.externalPortfolio, 1000)
            },
            services: servicesIn.slice(0, 30).map(s => ({
                title: ppCleanStr(s && s.title, 120),
                price: ppCleanStr(s && s.price, 120)
            })).filter(s => s.title || s.price),
            portfolioImages: portfolioIn.filter(u => typeof u === 'string' && u.trim()).slice(0, 12).map(u => u.trim()),
            posts: (Array.isArray(incoming.posts) ? incoming.posts : []).filter(p => p && typeof p === 'object' && ppCleanStr(p.text, 300)).slice(0, 30).map(p => ({
                id: ppCleanStr(p.id, 60) || `post_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                text: ppCleanStr(p.text, 300),
                date: ppCleanStr(p.date, 40),
                createdAt: p.createdAt || new Date()
            })),
            visibility: {
                showBio: visIn.showBio !== false,
                showActivity: visIn.showActivity !== false,
                showPortfolio: visIn.showPortfolio !== false,
                showServices: visIn.showServices !== false,
                showContactButtons: visIn.showContactButtons !== false,
                showSocialLinks: visIn.showSocialLinks !== false
            }
        };

        await studio.save();
        res.json({ success: true, message: 'Public profile updated!', publicProfile: studio.publicProfile });
    } catch (err) {
        console.error('Public Profile Save Error:', err);
        res.status(500).json({ success: false, message: 'Server error saving public profile.' });
    }
});

// ==========================================
// 📥 BOOKING LEADS — public inquiry + studio view
// ==========================================

// Resolve a Studio doc from a mini-website slug (same hyphen→space logic as /studio-page)
const findStudioBySlug = async (slugParam) => {
    const rawParam = decodeURIComponent(String(slugParam || ''));
    const searchName = rawParam.replace(/-/g, ' ').replace(/^\s+|\s+$/g, '').replace(/\s+/g, ' ');
    if (!searchName) return null;
    const escapedName = searchName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const nameRegex = new RegExp(`^\\s*${escapedName}\\s*$`, 'i');
    return Studio.findOne({ $or: [{ studioName: nameRegex }, { ownerName: nameRegex }] });
};

// Public: save a "Book a Shoot" inquiry lead (no auth — visitors aren't logged in)
app.post('/api/studio/:studioSlug/inquiry', async (req, res) => {
    try {
        const studio = await findStudioBySlug(req.params.studioSlug);
        if (!studio) return res.json({ success: false, message: 'Studio not found' });

        const { name, phone, eventDate, eventType, message } = req.body || {};
        const cleanName = ppCleanStr(name, 120);
        const cleanPhone = ppCleanStr(phone, 30);
        if (!cleanName || !cleanPhone) {
            return res.json({ success: false, message: 'Name and phone are required' });
        }

        studio.leads = Array.isArray(studio.leads) ? studio.leads : [];
        studio.leads.push({
            name: cleanName,
            phone: cleanPhone,
            eventDate: ppCleanStr(eventDate, 60),
            eventType: ppCleanStr(eventType, 120),
            message: ppCleanStr(message, 1000),
            createdAt: new Date()
        });
        if (studio.leads.length > 500) studio.leads = studio.leads.slice(-500);
        await studio.save();

        // 📩 Notify the studio about the new lead (email + web push, best-effort)
        const studioName = studio.studioName || studio.ownerName || 'Your Studio';
        const cleanMessage = ppCleanStr(message, 500);
        try {
            if (studio.email && !studio.email.includes('dummy_')) {
                snevioEmail(studio.email, `📩 New Booking Inquiry — ${studioName}`, {
                    badge: 'NEW LEAD',
                    title: 'Someone wants to book you',
                    bodyHtml: `
                        <p style="color:#e8e8ee;">Great news — a visitor just submitted a booking inquiry on your Snevio Mini-Website.</p>
                        ${goldInfoBoxHtml(`
                            <strong>Name:</strong> ${cleanName}<br/>
                            <strong>Phone:</strong> ${cleanPhone}<br/>
                            ${req.body.eventDate ? `<strong>Event Date:</strong> ${ppCleanStr(req.body.eventDate, 60)}<br/>` : ''}
                            ${req.body.eventType ? `<strong>Event Type:</strong> ${ppCleanStr(req.body.eventType, 120)}<br/>` : ''}
                            ${cleanMessage ? `<strong>Message:</strong> ${cleanMessage}` : ''}
                        `)}
                        <p style="color:#c9c9d1;">Reply on WhatsApp quickly — early replies win bookings. 🔥</p>`,
                    ctaText: '💬 Reply on WhatsApp →',
                    ctaUrl: (() => { const wa = studio.whatsappNumber || studio.publicProfile?.whatsappNumber || studio.whatsapp || ''; const digits = String(wa).replace(/\D/g, ''); return digits ? `https://wa.me/${digits}` : WEBSITE_URL; })(),
                    footerNote: 'You received this because a guest enquired via your Snevio Mini-Website.'
                }).catch(() => {});
            }
            const pushSub = await PushSubscription.findOne({ mobile: studio.mobile });
            if (pushSub && pushSub.subscription) {
                await webpush.sendNotification(pushSub.subscription, JSON.stringify({
                    title: '📩 New Booking Inquiry!',
                    body: `${cleanName} (${cleanPhone}) sent a booking inquiry via your Mini-Website. Tap to view.`,
                    url: WEBSITE_URL
                }));
            }
        } catch (notifyErr) {
            console.log('Studio lead notification failed (non-fatal):', notifyErr.message);
        }

        res.json({ success: true, message: 'Inquiry sent! The studio will contact you soon.' });
    } catch (err) {
        console.error('Studio inquiry error:', err);
        res.status(500).json({ success: false, message: 'Could not send inquiry right now.' });
    }
});

// Authenticated: studio fetches its own incoming leads
app.get('/api/studio/leads', authenticateToken, async (req, res) => {
    try {
        const rawId = req.user.mobile || req.user.email || '';
        const cleanId = getCleanMobile(rawId);
        const query = rawId.includes('@')
            ? { email: cleanId.toLowerCase() }
            : { mobile: { $in: Array.from(new Set([rawId, cleanId].filter(Boolean))) } };
        const studio = await Studio.findOne(query).select('leads studioName ownerName');
        if (!studio) return res.json({ success: false, message: 'Studio account not found' });

        const leads = (Array.isArray(studio.leads) ? studio.leads : [])
            .slice()
            .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
            .slice(0, 200);
        res.json({ success: true, leads, studioName: studio.studioName || studio.ownerName || '' });
    } catch (err) {
        console.error('Studio leads fetch error:', err);
        res.status(500).json({ success: false, message: 'Failed to fetch leads.' });
    }
});

// ==========================================
// 🚀 25. SMART ADVERTISEMENT ENGINE (TARGETED ADS)
// ==========================================

const adSchema = new mongoose.Schema({
    title: String,
    file: String, // Cloudinary URL
    fileType: String, // image or video
    targetLocation: { type: String, default: 'ALL' }, // Specific city or ALL
    targetInterest: { type: String, default: 'ALL' }, // Specific category
    actionLink: String, // Website or App link
    maxViews: { type: Number, default: 0 }, // 0 means Unlimited
    currentViews: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true },
    createdAt: { type: Date, default: Date.now }
});
const Advertisement = mongoose.models.Advertisement || mongoose.model('Advertisement', adSchema);

// 📤 Upload New Ad (From Admin Dashboard)
app.post('/api/auth/upload-ad', async (req, res) => {
    try {
        const newAd = await Advertisement.create(req.body);
        res.json({ success: true, message: "Smart Ad Created & Live! 🚀", data: newAd });
    } catch (err) {
        console.error("Ad Upload Error:", err);
        res.status(500).json({ success: false, message: "Server error uploading Ad." });
    }
});

// 📥 Fetch Targeted Ads for User Feed
app.post('/api/auth/get-targeted-ads', async (req, res) => {
    try {
        const { userLocation, userInterest } = req.body;
        
        // Find Ads where: Is Active AND (Current Views < Max Views OR Max Views is 0)
        let query = {
            isActive: true,
            $or: [ { maxViews: 0 }, { $expr: { $lt: ["$currentViews", "$maxViews"] } } ]
        };

        const activeAds = await Advertisement.find(query);

        // Smart Filtering (Show location/interest specific first, then global ads)
        const targetedAds = activeAds.filter(ad => {
            const locMatch = ad.targetLocation === 'ALL' || (userLocation && ad.targetLocation.toLowerCase().includes(userLocation.toLowerCase()));
            const intMatch = ad.targetInterest === 'ALL' || (userInterest && ad.targetInterest.toLowerCase() === userInterest.toLowerCase());
            return locMatch && intMatch;
        });

        res.json({ success: true, data: targetedAds.length > 0 ? targetedAds : activeAds });
    } catch (err) {
        res.status(500).json({ success: false, message: "Failed to fetch ads." });
    }
});

// 👁️ Track Ad Views to Auto-Stop Campaigns
app.post('/api/auth/track-ad-view', async (req, res) => {
    try {
        const { adId } = req.body;
        const ad = await Advertisement.findByIdAndUpdate(adId, { $inc: { currentViews: 1 } }, { new: true });
        
        // Auto-pause if max views reached
        if (ad && ad.maxViews > 0 && ad.currentViews >= ad.maxViews) {
            ad.isActive = false;
            await ad.save();
        }
        res.json({ success: true });
    } catch (e) {
        res.json({ success: false });
    }
});

// 🗑️ Delete Ad
app.post('/api/auth/delete-ad', async (req, res) => {
    try {
        await Advertisement.findByIdAndDelete(req.body.adId);
        res.json({ success: true, message: "Ad Permanently Deleted from Cloud DB." });
    } catch (e) {
        res.status(500).json({ success: false, message: "Failed to delete ad." });
    }
});

// ==========================================
// 🚀 26. SMART AUDIO EXTRACTOR & DIRECT MP3 UPLOADER
// ==========================================
const ffmpeg = require('fluent-ffmpeg');
const ffmpegPath = require('@ffmpeg-installer/ffmpeg').path;
ffmpeg.setFfmpegPath(ffmpegPath);

// 🔒 SECURE CLOUDINARY CONFIG
cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME || 'dq1wfpqhs', 
    api_key: process.env.CLOUDINARY_API_KEY || '938949614288297',       
    api_secret: process.env.CLOUDINARY_API_SECRET || 'Y0fHlu5CJbLwNPBjW-3PpPGSem0'  
});

// 🔥 SMART ROUTE: Handles both Video (Extract) and Audio (Direct Upload)
app.post('/api/auth/upload-split-video', authenticateToken, upload.single('videoFile'), async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ success: false, message: "No media file uploaded." });

        const inputFilePath = req.file.path;
        const mimeType = req.file.mimetype.toLowerCase();

        // 🟢 SCENARIO 1: USER UPLOADED DIRECT AUDIO (.mp3, .wav)
        if (mimeType.startsWith('audio/')) {
            console.log("🎵 Direct Audio Upload Detected. Skipping FFmpeg...");
            
            const cloudAudioRes = await cloudinary.uploader.upload(inputFilePath, {
                resource_type: 'video', // Note: Cloudinary requires 'video' type for audio files too
                folder: 'snevio_audio_splits'
            });

            // Clean up disk immediately
            fs.unlinkSync(inputFilePath);

            console.log("🎉 Direct Audio Uploaded Successfully!");
            return res.status(200).json({
                success: true,
                data: { audioCloudUrl: cloudAudioRes.secure_url }
            });
        }

        // 🔵 SCENARIO 2: USER UPLOADED VIDEO (.mp4) -> EXTRACT AUDIO
        if (mimeType.startsWith('video/')) {
            console.log("⚙️ Video Detected! FFmpeg Extracting Audio...");
            
            const tempDir = path.join(__dirname, 'temp');
            if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir);

            const timestamp = Date.now();
            const audioOutputPath = path.join(tempDir, `audio_${timestamp}.mp3`);

            // Extract Audio Process
            await new Promise((resolve, reject) => {
                ffmpeg(inputFilePath)
                    .output(audioOutputPath)
                    .noVideo() // Remove Video Stream to save space
                    .audioCodec('libmp3lame')
                    .on('end', resolve)
                    .on('error', reject)
                    .run();
            });

            console.log("☁️ Uploading Extracted Audio to Cloudinary...");
            const cloudAudioRes = await cloudinary.uploader.upload(audioOutputPath, {
                resource_type: 'video', 
                folder: 'snevio_audio_splits'
            });

            // Clean up both original video and temp mp3 from server
            fs.unlinkSync(inputFilePath);
            fs.unlinkSync(audioOutputPath);

            console.log("🎉 Audio Extracted & Uploaded Successfully!");
            return res.status(200).json({
                success: true,
                data: { audioCloudUrl: cloudAudioRes.secure_url }
            });
        }

        // 🔴 SCENARIO 3: INVALID FILE TYPE (Someone tried to upload a PDF or EXE)
        fs.unlinkSync(inputFilePath);
        return res.status(400).json({ success: false, message: "Invalid file format. Only Video or Audio allowed." });

    } catch (error) {
        console.error("Audio Processing Error:", error);
        // Fallback cleanup if something crashes
        if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
        return res.status(500).json({ success: false, message: "Server Error processing media." });
    }
});

// ==========================================
// 🔐 27. TEMPORARY MEDIA ACCESS (VIEW-ONLY)
// ==========================================
const sharedMediaSchema = new mongoose.Schema({
    senderMobile: String,
    senderName: String,
    receiverMobile: String,
    mediaUrl: String,
    mediaType: String,
    expiryDate: Date,
    createdAt: { type: Date, default: Date.now }
});
const SharedMedia = mongoose.models.SharedMedia || mongoose.model('SharedMedia', sharedMediaSchema);

// 📤 API 1: Grant Temporary Access
app.post('/api/auth/grant-media-access', authenticateToken, async (req, res) => {
    try {
        const { senderMobile, receiverMobile, mediaUrl, mediaType, hours } = req.body;
        
        if(senderMobile === receiverMobile) return res.json({ success: false, message: "You cannot share media with yourself!" });

        // ✅ NEW: Check if this exact media is already shared with this person
        const existingShare = await SharedMedia.findOne({ senderMobile, receiverMobile, mediaUrl });
        if(existingShare) {
            return res.json({ success: false, message: `⚠️ Already Shared! This ${mediaType} is already accessible to this user.` });
        }

        // Check if receiver exists
        const receiverAcc = await findAccount(receiverMobile);
        if (!receiverAcc) return res.json({ success: false, message: "User not found! Receiver must be registered on Snevio." });

        const expiryDate = new Date();
        expiryDate.setHours(expiryDate.getHours() + parseInt(hours));

        const senderAcc = await findAccount(senderMobile);
        const senderName = senderAcc ? (senderAcc.data.name || senderAcc.data.studioName) : "A User";

        await SharedMedia.create({
            senderMobile, senderName, receiverMobile, mediaUrl, mediaType, expiryDate
        });

        // Send Email Notification if receiver has an email
        if (receiverAcc.data.email && !receiverAcc.data.email.includes('dummy_')) {
            const subject = `🔐 Premium Media Shared With You — Snevio`;
            const html = renderSnevioEmail({
                badge: 'PRIVATE ACCESS',
                title: 'Someone shared a memory with you',
                bodyHtml: `
                    <p style="color:#e8e8ee;">Hello <strong style="color:#D4AF37;">${receiverAcc.data.name || 'there'}</strong>,</p>
                    <p style="color:#c9c9d1;"><strong style="color:#ffffff;">${senderName}</strong> has shared a premium ${mediaType} with you on Snevio.</p>
                    <p style="color:#ffb4b4;font-weight:bold;">⏳ This access expires in ${hours} hours — don\u2019t miss it.</p>`,
                ctaText: '🔓 Login to View →',
                ctaUrl: WEBSITE_URL,
                footerNote: 'Access is temporary and secure.'
            });
            sendBrevoEmail(receiverAcc.data.email, subject, html).catch(()=>console.log("Email failed"));
        }

        res.json({ success: true, message: `Access granted securely for ${hours} hours! Notification sent.` });
    } catch (e) {
        console.error(e);
        res.status(500).json({ success: false, message: "Server Error" });
    }
});

// 📥 API 2: Fetch Shared Media (Sent & Received)
app.post('/api/auth/get-shared-media', authenticateToken, async (req, res) => {
    try {
        const { mobile } = req.body;
        // Delete expired media first
        await SharedMedia.deleteMany({ expiryDate: { $lt: new Date() } });
        
        // Fetch both Received and Sent media
        const sharedWithMe = await SharedMedia.find({ receiverMobile: mobile }).sort({ createdAt: -1 });
        const sharedByMe = await SharedMedia.find({ senderMobile: mobile }).sort({ createdAt: -1 });
        
        res.json({ success: true, data: { sharedWithMe, sharedByMe } });
    } catch (e) {
        res.status(500).json({ success: false, message: "Server Error" });
    }
});

// 🗑️ API 3: Revoke Access (Cancel Sharing)
app.post('/api/auth/revoke-media-access', authenticateToken, async (req, res) => {
    try {
        const { id, mobile } = req.body;
        // Delete only if the sender is the one requesting
        await SharedMedia.findOneAndDelete({ _id: id, senderMobile: mobile });
        res.json({ success: true, message: "Access revoked successfully!" });
    } catch (e) {
        res.status(500).json({ success: false, message: "Server Error" });
    }
});

// ==========================================
// 💼 28. CAREER & VACANCY MANAGEMENT (ADMIN)
// ==========================================

// 1. Post Nayi Job (Admin)
app.post('/api/auth/add-vacancy', async (req, res) => {
    try {
        const newJob = await Vacancy.create(req.body);
        res.json({ success: true, message: "Job Vacancy posted successfully!", data: newJob });
    } catch (e) {
        res.status(500).json({ success: false, message: "Failed to post job." });
    }
});

// 2. Sari Jobs Fetch karna (Public / Profile Page)
app.get('/api/auth/get-vacancies', async (req, res) => {
    try {
        // Sirf wahi jobs dikhayega jo Active hain
        const jobs = await Vacancy.find({ isActive: true }).sort({ createdAt: -1 });
        res.json({ success: true, data: jobs });
    } catch (e) {
        res.status(500).json({ success: false, message: "Failed to fetch vacancies." });
    }
});

// 3. Job Delete karna (Admin)
app.post('/api/auth/delete-vacancy', async (req, res) => {
    try {
        await Vacancy.findByIdAndDelete(req.body.id);
        res.json({ success: true, message: "Job Vacancy removed!" });
    } catch (e) {
        res.status(500).json({ success: false, message: "Failed to delete vacancy." });
    }
});

// ==========================================
// ☁️ 29. STORAGE MANAGEMENT LOGIC (MULTIPLE CLOUDS)
// ==========================================

app.post('/api/auth/add-storage', authenticateToken, async (req, res) => {
    try {
        if(req.user.role !== 'ADMIN' && req.user.role !== 'OWNER') return res.json({success: false, message: "Unauthorized"});

        const { nickname, provider, maxLimitGB, credentials, setAsActive } = req.body;
        
        if (setAsActive) {
            await StorageConfig.updateMany({}, { isActive: false });
        }

        const newStorage = await StorageConfig.create({
            nickname, provider, maxLimitGB: maxLimitGB || 5, credentials, isActive: setAsActive || false
        });

        res.json({ success: true, message: 'Storage Account Added Successfully!', data: newStorage });
    } catch (error) {
        res.status(500).json({ success: false, message: "Failed to add storage account." });
    }
});

app.post('/api/auth/update-storage', authenticateToken, async (req, res) => {
    try {
        if(req.user.role !== 'ADMIN' && req.user.role !== 'OWNER') return res.json({success: false, message: "Unauthorized"});

        const { id, nickname, provider, maxLimitGB, credentials, setAsActive } = req.body;
        
        if (setAsActive) {
            await StorageConfig.updateMany({ _id: { $ne: id } }, { isActive: false });
        }

        await StorageConfig.findByIdAndUpdate(id, {
            nickname, provider, maxLimitGB, credentials, isActive: setAsActive
        });

        res.json({ success: true, message: 'Storage Updated Successfully!' });
    } catch (error) {
        res.status(500).json({ success: false, message: "Update failed." });
    }
});

app.get('/api/auth/list-storage', authenticateToken, async (req, res) => {
    try {
        if(req.user.role !== 'ADMIN' && req.user.role !== 'OWNER') return res.json({success: false, message: "Unauthorized"});
        const accounts = await StorageConfig.find().sort({ isActive: -1, createdAt: -1 });
        res.json({ success: true, data: accounts });
    } catch (error) {
        res.status(500).json({ success: false, message: "Failed to fetch storage configs." });
    }
});

app.post('/api/auth/set-active-storage', authenticateToken, async (req, res) => {
    try {
        if(req.user.role !== 'ADMIN' && req.user.role !== 'OWNER') return res.json({success: false, message: "Unauthorized"});
        const { accountId } = req.body;
        
        await StorageConfig.updateMany({}, { isActive: false });
        await StorageConfig.findByIdAndUpdate(accountId, { isActive: true });
        
        res.json({ success: true, message: 'Active Storage Updated!' });
    } catch (error) {
        res.status(500).json({ success: false, message: "Failed to update active storage." });
    }
});

app.post('/api/auth/delete-storage', authenticateToken, async (req, res) => {
    try {
        if(req.user.role !== 'ADMIN' && req.user.role !== 'OWNER') return res.json({success: false, message: "Unauthorized"});
        const { accountId } = req.body;
        
        const account = await StorageConfig.findById(accountId);
        if(account && account.isActive) {
            return res.json({ success: false, message: 'Cannot delete the currently Active storage. Switch active first.' });
        }

        await StorageConfig.findByIdAndDelete(accountId);
        res.json({ success: true, message: 'Storage Configuration Removed!' });
    } catch (error) {
        res.status(500).json({ success: false, message: "Failed to delete storage." });
    }
});

// ==========================================
// 🏢 30. STUDIO PLAN & LIMIT MANAGEMENT
// ==========================================

// A. Admin creates/updates a Subscription Plan
app.post('/api/auth/manage-subscription-plan', authenticateToken, async (req, res) => {
    try {
        if(req.user.role !== 'ADMIN' && req.user.role !== 'OWNER') return res.json({ success: false, message: "Unauthorized Action" });
        
        const { id, planName, storageLimitGB, monthlyPrice, yearlyPrice, discountPercentage, offerText, features, isActive } = req.body;

        const payload = {
            planName,
            storageLimitGB: Number(storageLimitGB),
            monthlyPrice: Number(monthlyPrice),
            yearlyPrice: Number(yearlyPrice) || 0,
            discountPercentage: Number(discountPercentage) || 0,
            offerText: offerText || '',
            features: features || [],
            isActive: isActive !== undefined ? isActive : true
        };

        if (id) {
            await SubscriptionPlan.findByIdAndUpdate(id, payload);
            return res.json({ success: true, message: "Subscription Plan updated successfully!" });
        } else {
            await SubscriptionPlan.create(payload);
            return res.json({ success: true, message: "New Subscription Plan created!" });
        }
    } catch (e) {
        console.error(e);
        res.status(500).json({ success: false, message: "Server error managing plans." });
    }
});

// B. Get all Subscription Plans (Public/Studio accessible)
app.get('/api/auth/get-subscription-plans', async (req, res) => {
    try {
        const plans = await SubscriptionPlan.find({ isActive: true }).sort({ storageLimitGB: 1 });
        res.json({ success: true, data: plans });
    } catch (e) {
        res.status(500).json({ success: false, message: "Failed to fetch plans." });
    }
});

// C. Admin fetches ALL plans (even inactive ones)
app.get('/api/auth/admin-get-subscription-plans', authenticateToken, async (req, res) => {
    try {
        if(req.user.role !== 'ADMIN' && req.user.role !== 'OWNER') return res.json({ success: false, message: "Unauthorized Action" });
        const plans = await SubscriptionPlan.find().sort({ storageLimitGB: 1 });
        res.json({ success: true, data: plans });
    } catch (e) {
        res.status(500).json({ success: false, message: "Failed to fetch plans." });
    }
});

// D. Delete a plan
app.post('/api/auth/delete-subscription-plan', authenticateToken, async (req, res) => {
    try {
        if(req.user.role !== 'ADMIN' && req.user.role !== 'OWNER') return res.json({ success: false, message: "Unauthorized" });
        await SubscriptionPlan.findByIdAndDelete(req.body.id);
        res.json({ success: true, message: "Plan deleted permanently." });
    } catch (e) {
        res.status(500).json({ success: false, message: "Failed to delete plan." });
    }
});

// E. Admin Manual Override Studio Plan (Modified to read dynamic plans)
app.post('/api/auth/update-studio-storage-plan', authenticateToken, async (req, res) => {
    try {
        if(req.user.role !== 'ADMIN' && req.user.role !== 'OWNER') return res.json({ success: false, message: "Unauthorized Action" });

        const { targetMobile, newPlanName, customLimitGB, expiryDays } = req.body;
        
        const studio = await Studio.findOne({ mobile: getCleanMobile(targetMobile) });
        if(!studio) return res.json({ success: false, message: "Studio not found" });

        let allocated = 5; // Fallback
        
        if (newPlanName === 'CUSTOM') {
            allocated = parseFloat(customLimitGB) || 5;
        } else if (newPlanName === 'FREE') {
            allocated = 5;
        } else {
            // Find the dynamic plan created by Admin
            const selectedPlan = await SubscriptionPlan.findOne({ planName: newPlanName });
            if (selectedPlan) allocated = selectedPlan.storageLimitGB;
        }

        // Calculate Expiry Date
        let expiryDate = null;
        if (expiryDays && parseInt(expiryDays) > 0) {
            expiryDate = new Date();
            expiryDate.setDate(expiryDate.getDate() + parseInt(expiryDays));
        }

        await Studio.updateOne(
            { _id: studio._id },
            { 
                $set: { 
                    storagePlan: newPlanName, 
                    allocatedStorageGB: allocated,
                    planExpiryDate: expiryDate
                } 
            },
            { strict: false } 
        );

        res.json({ success: true, message: `Studio updated to ${newPlanName} (${allocated}GB) successfully!` });
    } catch (error) {
        console.error(error);
        res.status(500).json({ success: false, message: "Failed to update Studio Plan." });
    }
});

// ==========================================
// 📸 31. SMART ALBUM SELECTION ENGINE
// ==========================================

// 1. Studio Creates a New Selection Event (Triggers Email)
app.post('/api/auth/create-album-selection', authenticateToken, async (req, res) => {
    try {
        if(req.user.role !== 'STUDIO' && req.user.role !== 'ADMIN' && req.user.role !== 'OWNER') return res.json({ success: false, message: "Unauthorized Action" });

        const { clientMobile, clientEmail, folderName, sheetLimit, imagesPerSheet, costPerExtraSheet, totalPhases, fileUrls, cloudProvider, uploaderName, uploaderRole, assignToStudio } = req.body; 

        // 🛑 ANTI-EMPTY FOLDER SHIELD FOR SMART ALBUM
        if (!fileUrls || fileUrls.length === 0) {
            return res.status(400).json({ success: false, message: "Upload failed on the cloud. Smart Album creation aborted to prevent empty project." });
        }

        // 🔥 THE REAL BUG FIX: Studio upload karega toh uska apna mobile use hoga, Admin karega toh assignToStudio check hoga!
        let targetStudioMobile = req.user.mobile;
        if (req.user.role === 'ADMIN' || req.user.role === 'OWNER') {
            targetStudioMobile = (assignToStudio && assignToStudio.trim() !== '') ? assignToStudio : ("ADMIN_ONLY_" + req.user.mobile);
        }

        const studioAcc = await Studio.findOne({ mobile: targetStudioMobile });
        const sName = studioAcc ? (studioAcc.studioName || studioAcc.ownerName) : (req.user.role === 'STUDIO' ? req.user.name : 'Snevio Admin');

        // ✅ FORMAT IMAGES (Smart Logic for Normal Arrays vs New Objects)
        const imageObjects = fileUrls.map(item => {
            if (typeof item === 'string') {
                return { url: item, previewUrl: item, status: 'active', selectedBy: [], subFolder: 'Main Event', deletedAt: null };
            } else {
                // 🔥 NAYA: previewUrl ko database me save kar rahe hain
                return { url: item.url, previewUrl: item.previewUrl || item.url, status: 'active', selectedBy: [], subFolder: item.subFolder || 'Main Event', deletedAt: null };
            }
        });

        // ✅ Extract raw URLs for fallback
        const rawUrls = imageObjects.map(img => img.url);

        // 1. Pata karo abhi konsa cloud active hai (Taaki use lock kar sakein)
        const activeCloud = await getOrUpdateActiveStorage(0.05, req.user?.mobile, req.user?.role);

        const newSelection = await AlbumSelection.create({
            // studioMobile: यह वो व्यक्ति है जिसने प्रोजेक्ट बनाया (Admin या Studio)
            studioMobile: req.user.mobile, 
            
            // assignToStudio: यह वो Studio है जिसके पास यह काम गया है
            assignToStudio: targetStudioMobile,

            studioMobile: targetStudioMobile, 
            studioName: sName,
            uploaderName: uploaderName || sName || 'Snevio Admin',
            uploaderRole: uploaderRole || 'Studio Partner', 
            clientMobile: getCleanMobile(clientMobile),
            clientEmail: clientEmail,
            folderName: folderName,
            sheetLimit: Number(sheetLimit) || 0,
            imagesPerSheet: Number(imagesPerSheet) || 0,
            costPerExtraSheet: Number(costPerExtraSheet) || 0,
            totalPhases: Number(totalPhases) || 3,
            cloudProvider: activeCloud.provider || 'CLOUDINARY',
            storageConfigId: activeCloud._id, // 🔥 YAHAN CLOUD ID SAVE HO RAHI HAI
            images: imageObjects,
            allImages: rawUrls
        });

        // 📩 Fire Email to Client (The Magic Link)
        if (clientEmail && !clientEmail.includes('dummy_')) {
            const magicLink = `${WEBSITE_URL}client-dashboard`; // Yahan user login karke seedha select karega
            
            const htmlContent = renderSnevioEmail({
                badge: 'ALBUM SELECTION',
                title: 'Your photos are ready to relive',
                bodyHtml: `
                    <p style="color:#e8e8ee;">Hello,</p>
                    <p style="color:#c9c9d1;"><strong style="color:#D4AF37;">${sName}</strong> has uploaded your event photos for the album selection process.</p>
                    ${goldInfoBoxHtml(`
                        <strong>📁 Event:</strong> ${folderName}<br/>
                        <span style="color:#8a8a95;font-size:13px;">Select your favourites in ${totalPhases} phases — collaborate with family and lock in every memory.</span>
                    `)}
                    <p style="color:#c9c9d1;">Your selections are saved on permanent cloud storage, so nothing is ever lost.</p>`,
                ctaText: '✨ Log In & Start Selecting →',
                ctaUrl: magicLink,
                footerNote: 'Powered by Snevio Cloud — Black & Gold media experience.'
            });
            sendBrevoEmail(clientEmail, `📸 Album Selection Ready: ${folderName}`, htmlContent).catch(e => console.log("Selection email failed"));
        }

        // ✅ RECORD SELECTION CREATION HISTORY (SMART ROUTING)
        const dateStr = new Date().toLocaleDateString('en-IN', {timeZone: 'Asia/Kolkata'}) + ' ' + new Date().toLocaleTimeString('en-IN', {timeZone: 'Asia/Kolkata', hour: '2-digit', minute:'2-digit'});
        
        // 1. Log for Studio/Admin (Sender)
        const uploadReport = req.body.uploadReport || null; // 🔥 NAYA: Catch Report
        if (req.user && req.user.mobile) {
            if (req.user.role === 'STUDIO') {
                await Studio.updateOne({ mobile: req.user.mobile }, { $push: { "wallet.history": { $each: [{ action: `Created Album Selection for ${clientMobile}`, amount: `📂 ${folderName}`, date: dateStr, type: "upload", report: uploadReport }], $position: 0 } }}, { strict: false });
            } else if (req.user.role === 'ADMIN' || req.user.role === 'OWNER') {
                await Admin.updateOne({ mobile: req.user.mobile }, { $push: { "logs": { $each: [{ action: `Created Album Selection for ${clientMobile} (📂 ${folderName})`, time: new Date() }], $position: 0 } }}, { strict: false });
            }
        }

        // 2. Log for Client (Receiver)
        const clientCleanMobile = getCleanMobile(clientMobile);
        await User.updateOne({ mobile: clientCleanMobile }, { $push: { "wallet.history": { $each: [{ action: `Received Album Selection Link`, amount: `📂 ${folderName}`, date: dateStr, type: "received" }], $position: 0 } }}, { strict: false });

        // ✅ UPLOADER SUCCESS NOTIFICATION
        if (req.user && req.user.role === 'STUDIO') {
            const uploader = await Studio.findOne({ mobile: req.user.mobile });
            if (uploader && uploader.email && !uploader.email.includes('dummy_')) {
                snevioEmail(uploader.email, `✅ Smart Album Live: ${folderName}`, {
                    badge: 'ALBUM READY',
                    title: 'Your selection album is live',
                    bodyHtml: `<p style="color:#e8e8ee;">Great news — the smart selection album for <strong style="color:#D4AF37;">${folderName}</strong> has been published and the client has been notified. Sit back and watch the selections roll in. 📸</p>`,
                    ctaText: '📊 Open Dashboard →',
                    ctaUrl: WEBSITE_URL,
                    footerNote: 'Client selections are stored on permanent cloud storage.'
                }).catch(()=>{});
            }
        }

        res.json({ success: true, message: "Selection Event Created! Client Notified.", data: newSelection });
    } catch (e) {
        console.error(e);
        // ✅ UPLOADER FAILED NOTIFICATION & HISTORY LOG
        if (req.user && req.user.role === 'STUDIO') {
            const dateStr = new Date().toLocaleDateString('en-IN', {timeZone: 'Asia/Kolkata'}) + ' ' + new Date().toLocaleTimeString('en-IN', {timeZone: 'Asia/Kolkata', hour: '2-digit', minute:'2-digit'});
            const uploader = await Studio.findOneAndUpdate({ mobile: req.user.mobile }, { $push: { "wallet.history": { $each: [{ action: `Failed Selection Upload for ${req.body.clientMobile}`, amount: `❌ Error`, date: dateStr, type: "upload" }], $position: 0 } }});
            if (uploader && uploader.email && !uploader.email.includes('dummy_')) {
                snevioEmail(uploader.email, `❌ Selection Upload Failed`, {
                    badge: 'UPLOAD ISSUE',
                    title: 'Selection album upload failed',
                    bodyHtml: `<p style="color:#e8e8ee;">We couldn\u2019t send the selection album to <strong>${req.body.clientMobile}</strong>.</p>${goldInfoBoxHtml(`<span style="color:#ff9d9d;">Error: ${e.message}</span>`)}<p style="color:#c9c9d1;">Please retry from your dashboard — no partial data was saved.</p>`,
                    ctaText: '🔄 Try Again →',
                    ctaUrl: WEBSITE_URL,
                    footerNote: 'Automated upload alert from Snevio.'
                }).catch(()=>{});
            }
        }
        res.status(500).json({ success: false, message: "Server error creating selection." });
    }
});

// 2. Fetch Selections (For Studio Dashboard)
app.post('/api/auth/get-studio-selections', authenticateToken, async (req, res) => {
    try {
        if(req.user.role !== 'STUDIO' && req.user.role !== 'ADMIN' && req.user.role !== 'OWNER') {
            return res.json({ success: false, message: "Unauthorized Action" });
        }
        
        const cleanMobile = String(req.user.mobile).trim();

        let query = {};

        // 🛡️ ADMIN/OWNER: Sab kuch dekho
        if (req.user.role === 'ADMIN' || req.user.role === 'OWNER') {
            query = {}; 
        } 
        // 👤 STUDIO: Woh sab dekho jo tumne banaya (studioMobile) YA jo tumhe mila (assignToStudio)
        else {
            query = {
                $or: [
                    { studioMobile: cleanMobile },
                    { assignToStudio: cleanMobile }
                ]
            };
        }

        const selections = await AlbumSelection.find(query).sort({ createdAt: -1 });
        res.json({ success: true, data: selections });
    } catch (e) {
        console.error("Selection Fetch Error:", e);
        res.status(500).json({ success: false, message: "Server error during fetch." });
    }
});

// 🔄 MOVE IMAGE BETWEEN ALBUMS (SPLIT LOGIC)
app.post('/api/auth/move-image-album', authenticateToken, async (req, res) => {
    try {
        const { projectId, imageUrl, targetAlbum } = req.body; // targetAlbum: 'Album 1' or 'Album 2'

        const project = await AlbumSelection.findById(projectId);
        if (!project) return res.status(404).json({ success: false, message: "Project not found" });

        // Image dhoondo aur uska tag badal do
        const updatedImages = project.images.map(img => {
            if (img.url === imageUrl) {
                return { ...img, albumTag: targetAlbum }; 
            }
            return img;
        });

        await AlbumSelection.updateOne({ _id: projectId }, { $set: { images: updatedImages } }, { strict: false });

        res.json({ success: true, message: `Moved to ${targetAlbum}` });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

// 3. Fetch Selections (OPTIMIZED: Lightweight Initial Load)
app.post('/api/auth/get-user-selections', authenticateToken, async (req, res) => {
    try {
        const clientMobile = getCleanMobile(req.body.mobile);
        if(!clientMobile) return res.json({ success: false, message: "Invalid Mobile" });
        
        // 🔥 NAYA: 'images' aur 'allImages' jaisi bhaari arrays ko shuru mein load mat karo
        const selections = await AlbumSelection.find({ 
            $or: [
                { clientMobile: clientMobile },
                { "familyMembers.mobile": clientMobile } 
            ]
        }).select('-allImages').lean().sort({ createdAt: -1 });
        
        // Har project ke andar ki 'images' array ko halka karo
        const lightweightSelections = selections.map(project => {
            if (project.images && project.images.length > 0) {
                project.totalImagesCount = project.images.length;
                // Sirf shuru ki 1-2 photo bhej do thumbnail/preview ke liye
                project.images = project.images.slice(0, 5);
            }
            return project;
        });

        res.json({ success: true, data: lightweightSelections });
    } catch (e) {
        res.status(500).json({ success: false, message: "Failed to fetch user selections." });
    }
});

// 🔥 NAYA ROUTE: Pura folder load karne ke liye (Jab user folder par click karega)
app.post('/api/auth/get-selection-folder-data', authenticateToken, async (req, res) => {
    try {
        const { projectId } = req.body;
        // Ab poori details (saari images) bhejenge
        const projectData = await AlbumSelection.findById(projectId);
        
        if (projectData) {
            res.json({ success: true, data: projectData });
        } else {
            res.json({ success: false, message: "Project not found" });
        }
    } catch (e) {
        res.status(500).json({ success: false, message: "Server error fetching full folder." });
    }
});

// 📸 API: Save Merged Selection
app.post('/api/auth/save-merged-selection', authenticateToken, async (req, res) => {
    try {
        const { projectId, mergedImages } = req.body;
        await AlbumSelection.updateOne(
            { _id: projectId }, 
            { $set: { mergedImages: mergedImages } }, 
            { strict: false }
        );
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ success: false });
    }
});

app.post('/api/auth/invite-family-selection', authenticateToken, async (req, res) => {
    try {
        const { projectId, senderMobile, familyMobile, nickname, cost } = req.body;

        const account = await findAccount(senderMobile);
        if (!account) return res.json({ success: false, message: "Account not found" });

        let wallet = account.data.wallet || { coins: 0, history: [] };
        
        // 🛡️ BACKEND SECURITY: VIP Invite is Free
        const activePlan = account.data.activePlan;
        const isVIP = activePlan && activePlan.type === 'VIP' && new Date(activePlan.validUntil) > new Date();
        const finalCost = isVIP ? 0 : parseInt(cost);

        if (wallet.coins < finalCost) return res.json({ success: false, message: "Not enough coins!" });

        const selection = await AlbumSelection.findById(projectId);
        if (!selection) return res.json({ success: false, message: "Selection project not found." });

        // ✅ NEW: Smart Duplicate Check (Prevents coin deduction for same folder)
        const alreadyInvited = (selection.familyMembers || []).find(f => f.mobile === getCleanMobile(familyMobile));
        if (alreadyInvited) {
            return res.json({ 
                success: false, 
                message: `⚠️ Already Shared! You have already invited ${alreadyInvited.nickname || familyMobile} to the "${selection.folderName}" folder.` 
            });
        }

        // Cut Coins (FIXED: Deduct finalCost instead of cost, and only if > 0)
        if (finalCost > 0) {
            wallet.coins -= finalCost;
            wallet.history.unshift({
                action: `Family Invite Sent to ${nickname || familyMobile}`,
                amount: `-${finalCost} Coins`,
                date: new Date().toLocaleDateString('en-IN', {timeZone: 'Asia/Kolkata'}),
                type: "debit"
            });
        }

        if (account.type === 'STUDIO') await Studio.updateOne({ mobile: senderMobile }, { $set: { wallet } }, { strict: false });
        else await User.updateOne({ mobile: senderMobile }, { $set: { wallet } }, { strict: false });

        // ✅ Push as an Object with Nickname
        await AlbumSelection.findByIdAndUpdate(projectId, {
            $push: { familyMembers: { mobile: getCleanMobile(familyMobile), nickname: nickname || 'Family', hasSubmitted: false } }
        }, { strict: false });

        res.json({ success: true, wallet, message: "Family member invited successfully!" });
    } catch (e) {
        console.error(e);
        res.status(500).json({ success: false, message: "Server error during invitation." });
    }
});

// 4. Update Selection Phase & Finalize Engine (CRASH-PROOF & EMAIL ENABLED)
app.post('/api/auth/update-album-selection', authenticateToken, async (req, res) => {
    try {
        const { projectId, selectedImages, isFinal, isFamilyMember, userMobile, isDraftOnly, currentPhase } = req.body; 
        
        const selection = await AlbumSelection.findById(projectId).lean();
        if (!selection) return res.json({ success: false, message: "Project not found" });

        // 🛡️ SAFE ARRAYS: Prevents 500 Internal Server Errors
        const safeImages = Array.isArray(selection.images) ? selection.images : [];
        const safeSelectedImages = Array.isArray(selectedImages) ? selectedImages : [];

        // ✅ EXPLICIT PHASE CHANGE LOGIC (For "Edit Selection" & "Start Now" buttons)
        // Check if selectedImages is completely missing from req.body
        if (currentPhase !== undefined && req.body.selectedImages === undefined) {
            await AlbumSelection.updateOne({ _id: projectId }, { $set: { currentPhase: currentPhase } }, { strict: false });
            return res.json({ success: true, message: `Phase successfully updated to ${currentPhase}` });
        }

        // ✅ AUTO-SAVE DRAFT LOGIC (For Step-by-Step Wizard Navigation)
        if (isDraftOnly) {
            const updatedImages = safeImages.map(img => {
                if (safeSelectedImages.includes(img.url)) img.status = 'selected';
                else img.status = 'active'; 
                return img;
            });
            await AlbumSelection.updateOne({ _id: projectId }, { $set: { images: updatedImages } }, { strict: false });
            return res.json({ success: true, message: "Draft Auto-Saved." });
        }

        // ✅ IF FAMILY MEMBER IS VOTING
        if (isFamilyMember && userMobile) {
            safeImages.forEach(img => {
                if (!img.selectedBy) img.selectedBy = [];
                // Add vote if selected
                if (safeSelectedImages.includes(img.url)) {
                    if (!img.selectedBy.includes(userMobile)) img.selectedBy.push(userMobile);
                } else {
                    // Remove vote if deselected
                    img.selectedBy = img.selectedBy.filter(m => m !== userMobile);
                }
            });

            // Mark this family member as 'submitted' if they click the final submit
            if (isFinal && selection.familyMembers) {
                const fm = selection.familyMembers.find(f => f.mobile === userMobile);
                if (fm) fm.hasSubmitted = true;
            }

            await AlbumSelection.updateOne(
                { _id: projectId }, 
                { $set: { images: safeImages, familyMembers: selection.familyMembers } }, 
                { strict: false }
            );
            
            return res.json({ 
                success: true, 
                message: isFinal ? "Selections sent to the main client successfully! ❤️" : "Draft saved successfully." 
            });
        }

        // --- BELOW IS THE REGULAR LOGIC FOR MAIN CLIENT ---
        const sevenDaysFromNow = new Date();
        sevenDaysFromNow.setDate(sevenDaysFromNow.getDate() + 7);

        // 1. Update image statuses safely
        const updatedImages = safeImages.map(img => {
            let newStatus = isFinal ? 'rejected' : 'active';
            if (safeSelectedImages.includes(img.url)) {
                newStatus = 'selected';
            }
            return {
                ...img,
                status: newStatus,
                deletedAt: (newStatus === 'rejected' && isFinal) ? sevenDaysFromNow : img.deletedAt
            };
        });

        let updatePayload = { images: updatedImages };
        let extraAmountToPay = 0;
        let nextPhaseMsg = "";

        // 2. 💰 If Final Phase, Calculate any extra charges
        if (isFinal) {
            const totalAllowed = (selection.sheetLimit || 0) * (selection.imagesPerSheet || 0);
            const extraImages = Math.max(0, safeSelectedImages.length - totalAllowed);
            const extraSheets = selection.imagesPerSheet > 0 ? Math.ceil(extraImages / selection.imagesPerSheet) : 0;
            extraAmountToPay = extraSheets * (selection.costPerExtraSheet || 0);

            updatePayload.extraAmountToPay = extraAmountToPay;
            updatePayload.isPaid = extraAmountToPay === 0;
            updatePayload.status = 'Completed';
            updatePayload.completedAt = new Date();

            // ✅ NEW: Default Delivery Date = Today + 25 Days
            const deliveryDate = new Date();
            deliveryDate.setDate(deliveryDate.getDate() + 25);
            updatePayload.expectedDeliveryDate = deliveryDate;
            updatePayload.remindersSent = []; // Track emails sent
        } else {
            // Move to next phase
            updatePayload.currentPhase = (selection.currentPhase || 1) + 1;
            updatePayload.status = `Phase ${updatePayload.currentPhase} Pending`;
            nextPhaseMsg = `You have successfully completed Phase ${selection.currentPhase}. You can now proceed to Phase ${updatePayload.currentPhase} in your dashboard.`;
        }

        // 3. FORCE SAVE into Database
        await AlbumSelection.updateOne(
            { _id: projectId }, 
            { $set: updatePayload }, 
            { strict: false }
        );

        // 4. 📩 FIRE EMAIL NOTIFICATIONS
        if (isFinal) {
            // Email to Studio
            const studioAcc = await Studio.findOne({ mobile: selection.studioMobile });
            if (studioAcc && studioAcc.email) {
                snevioEmail(studioAcc.email, `🎉 Client Finalized Selection: ${selection.folderName}`, {
                    badge: 'SELECTION COMPLETE',
                    title: 'Your client has locked their picks',
                    bodyHtml: `
                        <p style="color:#e8e8ee;">Your client has finalized their photo selections for <strong style="color:#D4AF37;">${selection.folderName}</strong>.</p>
                        ${goldInfoBoxHtml(`<strong>Total Selected:</strong> ${safeSelectedImages.length} photos<br/>${extraAmountToPay > 0 ? `<strong style="color:#ffb4b4;">Extra Sheets Charge:</strong> ₹${extraAmountToPay}` : '<strong style="color:#7ee2a8;">No extra charges</strong>'}`)}
                        <p style="color:#c9c9d1;">Everything is safely stored on permanent cloud storage — start production whenever you\u2019re ready.</p>`,
                    ctaText: '📊 View in Dashboard →',
                    ctaUrl: WEBSITE_URL,
                    footerNote: 'Automated notification from Snevio Studio tools.'
                }).catch(() => {});
            }
            
            // Email to Client
            if (selection.clientEmail && !selection.clientEmail.includes('dummy_')) {
                snevioEmail(selection.clientEmail, `✅ Selection Confirmed — ${selection.folderName}`, {
                    badge: 'ALL DONE',
                    title: 'Your picks are officially locked',
                    bodyHtml: `
                        <p style="color:#e8e8ee;">Thank you for finalizing your photos for <strong style="color:#D4AF37;">${selection.folderName}</strong>.</p>
                        ${goldInfoBoxHtml(`<strong>Photos Selected:</strong> ${safeSelectedImages.length}<br/>${extraAmountToPay > 0 ? `<strong style="color:#ffb4b4;">Estimated Extra Charge:</strong> ₹${extraAmountToPay} (the studio will contact you)` : '<strong style="color:#7ee2a8;">No extra charges</strong>'}`)}
                        <p style="color:#c9c9d1;">The studio has been notified and will begin crafting your album. This is going to be beautiful. 📸</p>`,
                    ctaText: '🏠 Back to Snevio →',
                    ctaUrl: WEBSITE_URL,
                    footerNote: 'Your selections are permanently archived on Snevio cloud.'
                }).catch(() => {});
            }
        } else {
            // Email to Client for Phase progression (Phase 1 -> 2, etc.)
            if (selection.clientEmail && !selection.clientEmail.includes('dummy_')) {
                snevioEmail(selection.clientEmail, `💾 Phase ${selection.currentPhase} Saved — ${selection.folderName}`, {
                    badge: 'PROGRESS SAVED',
                    title: `Phase ${selection.currentPhase} complete`,
                    bodyHtml: `
                        <p style="color:#e8e8ee;">You have successfully saved your progress for <strong style="color:#D4AF37;">${selection.folderName}</strong>.</p>
                        <p style="color:#c9c9d1;">${nextPhaseMsg}</p>
                        ${goldInfoBoxHtml(`<strong>Shortlisted so far:</strong> ${safeSelectedImages.length} photos`)}
                        <p style="color:#c9c9d1;">Your picks are safely stored — pick up right where you left off.</p>`,
                    ctaText: '📸 Continue Selection →',
                    ctaUrl: WEBSITE_URL,
                    footerNote: 'Progress is auto-saved on permanent cloud storage.'
                }).catch(() => {});
            }
        }

        res.json({ 
            success: true, 
            message: isFinal ? "Selection Finalized successfully! Notification sent to studio." : `Selection locked. Moving to Phase ${updatePayload.currentPhase}.` 
        });

    } catch (e) {
        console.error("Selection Update Error:", e);
        res.status(500).json({ success: false, message: "Server error during selection update.", error: e.message });
    }
});

// 🔥 NAYA: User manually Freezes the album before 72 hours
app.post('/api/auth/freeze-selection', authenticateToken, async (req, res) => {
    try {
        const { projectId } = req.body;
        const project = await AlbumSelection.findById(projectId);
        
        if (!project) return res.json({ success: false, message: 'Project not found' });

        project.isFrozen = true;
        project.status = 'Confirmed'; // Studio can now download it!
        await project.save();

        // 📩 SEND NOTIFICATION TO STUDIO
        const studioAcc = await Studio.findOne({ mobile: project.studioMobile });
        if (studioAcc && studioAcc.email) {
            snevioEmail(studioAcc.email, `🚀 Album Locked Early: ${project.folderName}`, {
                badge: 'CLIENT LOCKED',
                title: 'Selection confirmed ahead of schedule',
                bodyHtml: `
                    <p style="color:#e8e8ee;">Good news! Your client <strong style="color:#D4AF37;">${project.clientMobile}</strong> has manually confirmed and locked their selection for <strong style="color:#ffffff;">${project.folderName}</strong>.</p>
                    <p style="color:#c9c9d1;">No need to wait for the 72-hour window — you can start album production right now. 🏆</p>`,
                ctaText: '📊 Open Dashboard →',
                ctaUrl: WEBSITE_URL,
                footerNote: 'Automated notification from Snevio Studio tools.'
            }).catch(() => {});
        }

        res.json({ success: true, message: 'Album Frozen Successfully!' });
    } catch (err) {
        console.error("Freeze Error:", err);
        res.status(500).json({ success: false, message: 'Server error freezing album.' });
    }
});

// ==========================================
// 🔀 SMART SPLIT WORKFLOW APIs
// ==========================================

// 1. Initial Final Submit by User (Starts 72h timer)
app.post('/api/auth/projects/:id/final-submit', authenticateToken, async (req, res) => {
    try {
        const project = await AlbumSelection.findById(req.params.id);
        if (!project) return res.status(404).json({ success: false, message: 'Project not found' });

        project.status = 'Submitted';
        
        // 🔥 FIX: 72H Timer सिर्फ पहली बार सेट होगा, एडिट करने पर रीसेट नहीं होगा!
        if (!project.finalSubmissionDate) {
            project.finalSubmissionDate = new Date(); 
        }
        
        await project.save();
        res.json({ success: true, message: 'Data submitted successfully. Split option available for 72h.', project });
    } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// 2. User requests to enter Split Mode
app.post('/api/auth/projects/:id/request-split', authenticateToken, async (req, res) => {
    try {
        const project = await AlbumSelection.findById(req.params.id);
        
        // Check if 72 hours passed
        const now = new Date();
        const submittedAt = new Date(project.finalSubmissionDate);
        const hoursDiff = (now - submittedAt) / (1000 * 60 * 60);

        if (hoursDiff > 72) {
            return res.status(400).json({ success: false, message: 'Split option expired (72 hours limit).' });
        }

        project.status = 'Split Mode';
        project.isSplitRequested = true;
        project.extraCharges = 2000; // ⚠️ Standard Split Album Charge
        
        await project.save();
        res.json({ success: true, message: 'Project is now in Split Mode.', project });
    } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// 3. User finishes splitting and confirms finally
app.post('/api/auth/projects/:id/confirm-split', authenticateToken, async (req, res) => {
    try {
        const project = await AlbumSelection.findById(req.params.id);
        
        const selectedImages = project.images.filter(img => img.status === 'selected');
        const album1 = selectedImages.filter(img => !img.albumTag || img.albumTag === 'Album 1');
        const album2 = selectedImages.filter(img => img.albumTag === 'Album 2');

        project.status = 'Confirmed'; // Studio can now download
        project.splitCompleted = true;
        project.splitDetails = {
            hasSplit: album2.length > 0,
            album1Count: album1.length,
            album2Count: album2.length
        };
        
        await project.save();
        res.json({ success: true, message: 'Thank you! Studio will start production.', project });
    } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// ==========================================
// 📅 32. ALBUM DELIVERY & AUTOMATED REMINDERS
// ==========================================

// API for Studio to manually change the expected delivery date
app.post('/api/auth/update-album-delivery-date', authenticateToken, async (req, res) => {
    try {
        if(req.user.role !== 'STUDIO' && req.user.role !== 'ADMIN') return res.json({ success: false, message: "Unauthorized Action" });
        
        const { projectId, newDaysToAdd } = req.body;
        
        const newDate = new Date();
        newDate.setDate(newDate.getDate() + parseInt(newDaysToAdd));

        await AlbumSelection.updateOne(
            { _id: projectId }, 
            { 
                $set: { expectedDeliveryDate: newDate },
                $pull: { remindersSent: { $in: [10, 3, 1] } } // Reset reminders if date changes
            }, 
            { strict: false }
        );

        res.json({ success: true, message: `Delivery date updated to ${newDaysToAdd} days from today.` });
    } catch (e) {
        res.status(500).json({ success: false, message: "Server error." });
    }
});

// 🤖 THE AUTOMATED EMAIL ENGINE (Runs every 12 hours)
const checkAndSendReminders = async () => {
    console.log("🤖 Running Automated Album Reminder Check...");
    try {
        // Find projects that are completed but not yet physically delivered
        const activeProjects = await AlbumSelection.find({ status: 'Completed', isAlbumDelivered: { $ne: true } });

        const today = new Date();

        for (let project of activeProjects) {
            if (!project.expectedDeliveryDate || !project.clientEmail || !project.studioMobile) continue;

            // Calculate days left
            const deliveryDate = new Date(project.expectedDeliveryDate);
            const timeDiff = deliveryDate.getTime() - today.getTime();
            const daysLeft = Math.ceil(timeDiff / (1000 * 3600 * 24));

            let reminderToSend = null;

            if (daysLeft === 10 && !project.remindersSent?.includes(10)) reminderToSend = 10;
            else if (daysLeft === 3 && !project.remindersSent?.includes(3)) reminderToSend = 3;
            else if (daysLeft === 1 && !project.remindersSent?.includes(1)) reminderToSend = 1;

            if (reminderToSend) {
                console.log(`✉️ Sending ${reminderToSend}-Day Reminder for project ${project.folderName}...`);

                // 1. Email to Studio
                const studioAcc = await Studio.findOne({ mobile: project.studioMobile });
                if (studioAcc && studioAcc.email) {
                    snevioEmail(studioAcc.email, `⏳ ${reminderToSend} Days Left: ${project.folderName}`, {
                        badge: 'DELIVERY REMINDER',
                        title: `Album delivery in ${reminderToSend} day(s)`,
                        bodyHtml: `
                            <p style="color:#e8e8ee;">Hello Studio,</p>
                            <p style="color:#c9c9d1;">The album <strong style="color:#D4AF37;">${project.folderName}</strong> is expected to be delivered in exactly <strong style="color:#ffffff;">${reminderToSend} days</strong>.</p>
                            <p style="color:#c9c9d1;">Please ensure printing and binding are on track to hit the deadline — your client is counting on you. 📸</p>`,
                        ctaText: '📊 Open Dashboard →',
                        ctaUrl: WEBSITE_URL,
                        footerNote: 'Automated delivery reminder from Snevio.'
                    }).catch(()=>{});
                }

                // 2. Email to Client
                if (!project.clientEmail.includes('dummy_')) {
                    snevioEmail(project.clientEmail, `🎉 Your Album is Almost Ready! (${reminderToSend} Days Left)`, {
                        badge: 'ALMOST THERE',
                        title: 'Your memories are almost in hand',
                        bodyHtml: `
                            <p style="color:#e8e8ee;">Hello,</p>
                            <p style="color:#c9c9d1;">Your beautiful album for <strong style="color:#D4AF37;">${project.folderName}</strong> is almost ready!</p>
                            ${goldInfoBoxHtml(`<strong>Expected Delivery:</strong> in just ${reminderToSend} day(s)`)}
                            <p style="color:#c9c9d1;">We can\u2019t wait for you to hold those memories in your hands. ✨</p>`,
                        ctaText: '🏠 Back to Snevio →',
                        ctaUrl: WEBSITE_URL,
                        footerNote: 'Delivery updates from your Snevio studio partner.'
                    }).catch(()=>{});
                }

                // 3. Mark as sent in DB
                await AlbumSelection.updateOne(
                    { _id: project._id },
                    { $addToSet: { remindersSent: reminderToSend } },
                    { strict: false }
                );
            }
        }
    } catch (e) {
        console.log("Cron Error:", e.message);
    }
};

// Start the timer (Checks every 12 Hours: 12 * 60 * 60 * 1000 ms)
setInterval(checkAndSendReminders, 43200000); 
// Run once immediately on server start just to catch up
setTimeout(checkAndSendReminders, 10000);

// =====================================================================
// 🚀 NEW STUDIO DASHBOARD APIs (DATA MANAGEMENT & DELIVERY DATES)
// =====================================================================

// 1️⃣ 🚚 Update Expected Delivery Date for Album
app.post('/api/auth/update-album-delivery-date', authenticateToken, async (req, res) => {
    try {
        const { projectId, newDaysToAdd } = req.body;
        
        // Aaj ki date se 'newDaysToAdd' din aage ki date set karega
        const deliveryDate = new Date();
        deliveryDate.setDate(deliveryDate.getDate() + parseInt(newDaysToAdd));

        await AlbumSelection.findByIdAndUpdate(projectId, {
            expectedDeliveryDate: deliveryDate
        });

        res.json({ success: true, message: "Delivery date updated successfully" });
    } catch (error) {
        console.error(error);
        res.status(500).json({ success: false, message: "Server Error updating date" });
    }
});

// 2️⃣ 🗑️ Advanced Delete: Specific File / Sub-Folder / Entire Folder
app.post('/api/auth/delete-specific-data', authenticateToken, async (req, res) => {
    try {
        const { mobile, folderName, subFolderName, fileUrl } = req.body;
        
        const user = await User.findOne({ mobile });
        if (!user) return res.json({ success: false, message: "Client not found in database." });

        let updatedData = user.uploadedData || [];

        if (fileUrl) {
            // Delete a SPECIFIC FILE only
            updatedData = updatedData.map(folder => {
                if (folder.folderName === folderName) {
                    if (subFolderName) {
                        folder.subFolders = folder.subFolders.map(sub => {
                            if (sub.name === subFolderName) {
                                sub.files = sub.files.filter(f => f !== fileUrl);
                            }
                            return sub;
                        });
                    } else {
                        folder.files = folder.files.filter(f => f !== fileUrl);
                    }
                }
                return folder;
            });
        } else if (subFolderName) {
            // Delete an ENTIRE SUB-FOLDER (Date Folder)
            updatedData = updatedData.map(folder => {
                if (folder.folderName === folderName) {
                    folder.subFolders = folder.subFolders.filter(sub => sub.name !== subFolderName);
                }
                return folder;
            });
        } else {
            // Delete the ENTIRE MAIN FOLDER
            updatedData = updatedData.filter(folder => folder.folderName !== folderName);
        }

        // Save back to DB
        user.uploadedData = updatedData;
        await user.save();

        res.json({ success: true, updatedData: user.uploadedData, message: "Data deleted successfully!" });
    } catch (error) {
        console.error("Delete Error:", error);
        res.status(500).json({ success: false, message: "Server error while deleting data." });
    }
});

// 🗑️ Delete Smart Selection Project Completely
app.post('/api/auth/delete-selection-project', authenticateToken, async (req, res) => {
    try {
        const { projectId } = req.body;
        await AlbumSelection.findByIdAndDelete(projectId);
        res.json({ success: true, message: "Project deleted successfully" });
    } catch (error) {
        console.error(error);
        res.status(500).json({ success: false, message: "Server error deleting project" });
    }
});

// ==========================================
// 📥 SECURE DOWNLOAD PROXY (Bypasses CORS & CSP)
// ==========================================
app.post('/api/auth/proxy-download', async (req, res) => {
    try {
        const { fileUrl } = req.body;
        if (!fileUrl) return res.status(400).json({ success: false, message: "No URL provided" });

        // Stream the file directly from Cloudinary (or any cloud) to the client
        const response = await axios({
            url: fileUrl,
            method: 'GET',
            responseType: 'stream' // Very important for handling large files efficiently
        });

        // Set headers so the browser knows it's a file download
        res.setHeader('Content-Disposition', `attachment; filename="snevio_media_${Date.now()}.jpg"`);
        res.setHeader('Content-Type', response.headers['content-type']);
        
        // Pipe the stream
        response.data.pipe(res);
        
    } catch (error) {
        console.error("Proxy Download Error:", error.message);
        res.status(500).json({ success: false, message: "Failed to proxy download." });
    }
});

// ==========================================
// 🎁 SECURE DAILY LOGIN REWARD (MIDNIGHT IST RESET)
// ==========================================
app.post('/api/auth/claim-daily-login', async (req, res) => {
    const mobile = getCleanMobile(req.body.mobile);
    try {
        const account = await findAccount(mobile);
        if(!account) return res.json({ success: false, message: "Account not found" });

        let wallet = account.data.wallet || { coins: 0, history: [], currentStreak: 0 };

        // ✅ Get Current Date strictly in Indian Standard Time (IST)
        // Format YYYY-MM-DD ensures exact matching (e.g. "2026-04-19")
        const options = { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' };
        const todayIST = new Intl.DateTimeFormat('en-CA', options).format(new Date());

        // 🛑 If user already claimed today in IST, return false silently
        if (wallet.lastRewardDate === todayIST) {
            return res.json({ success: false, message: "Already claimed today." });
        }

        // 🎁 Add Coin, Update Date & Streak
        wallet.coins += 1;
        wallet.lastRewardDate = todayIST;
        wallet.currentStreak = (wallet.currentStreak || 0) + 1;

        const historyEntry = {
            action: `Daily Login Reward (Streak: ${wallet.currentStreak})`,
            amount: `+1 Coin`,
            date: new Date().toLocaleDateString('en-IN', {timeZone: 'Asia/Kolkata'}),
            type: "credit"
        };
        wallet.history = [historyEntry, ...(wallet.history || [])];

        // Safe DB Update
        if (account.type === 'STUDIO') {
            await Studio.updateOne({ mobile }, { $set: { wallet } }, { strict: false });
        } else {
            await User.updateOne({ mobile }, { $set: { wallet } }, { strict: false });
        }

        // Return success to trigger animation on frontend
        res.json({ success: true, wallet, streak: wallet.currentStreak });
    } catch (e) {
        console.error("Daily Reward Error:", e);
        res.status(500).json({ success: false, message: "Server error" });
    }
});

// 🔥 DANGER ZONE: Specific Cloud Data Wipe (ID Based)
app.delete('/api/auth/wipe-cloud/:id', authenticateToken, async (req, res) => {
    const { id } = req.params;
    const { adminPassword } = req.body;

    // 1. सुरक्षा जाँच: अपना मास्टर पासवर्ड यहाँ सेट करें
    const MASTER_PASSWORD = "shivam@9111"; // ⚠️ इसे अपनी पसंद के पासवर्ड से बदलें

    if (adminPassword !== MASTER_PASSWORD) {
        return res.status(403).json({ success: false, message: "🚨 ग़लत पासवर्ड! डेटा सुरक्षित है।" });
    }

    try {
        // 2. ID से उस खास क्लाउड की सेटिंग्स निकालें
        const targetCloud = await StorageConfig.findById(id);
        if (!targetCloud) return res.status(404).json({ success: false, message: "Cloud account नहीं मिला।" });

        console.log(`⚠️ Wiping all data from: ${targetCloud.nickname} (${targetCloud.provider})`);

        // 3. S3 Compatible Providers (AWS, Storj, R2, Backblaze) के लिए डिलीट लॉजिक
        if (['AWS_S3', 'STORJ', 'CLOUDFLARE_R2', 'BACKBLAZE'].includes(targetCloud.provider)) {
            const s3 = new AWS.S3({
                accessKeyId: targetCloud.credentials.apiKey,
                secretAccessKey: targetCloud.credentials.apiSecret,
                endpoint: (targetCloud.provider === 'STORJ') ? 'https://gateway.storjshare.io' : (targetCloud.provider === 'CLOUDFLARE_R2' || targetCloud.provider === 'BACKBLAZE' ? targetCloud.credentials.cloudName : undefined)
            });

            // A. Bucket के अंदर की फाइल्स की लिस्ट निकालें
            const listParams = { Bucket: targetCloud.credentials.bucketName };
            const listedObjects = await s3.listObjectsV2(listParams).promise();

            if (!listedObjects.Contents || listedObjects.Contents.length === 0) {
                // अगर फाइल्स नहीं हैं, तो सिर्फ काउंटर 0 कर दें
                targetCloud.usedStorageGB = 0;
                await targetCloud.save();
                return res.json({ success: true, message: "Cloud पहले से ही खाली है! काउंटर रिसेट कर दिया गया है।" });
            }

            // B. सारी फाइल्स को एक साथ (Batch Delete) उड़ाएं
            const deleteParams = {
                Bucket: targetCloud.credentials.bucketName,
                Delete: {
                    Objects: listedObjects.Contents.map(({ Key }) => ({ Key }))
                }
            };

            await s3.deleteObjects(deleteParams).promise();

            // C. डेटाबेस में उस क्लाउड का 'Used Space' 0 कर दें
            targetCloud.usedStorageGB = 0;
            await targetCloud.save();

            return res.json({ success: true, message: `💣 सफलता! ${targetCloud.nickname} की सारी फाइल्स डिलीट कर दी गई हैं और स्पेस रिसेट हो गया है।` });
        }

        // 4. ImgBB और Mega के लिए चेतावनी (चूंकि उनकी API बल्क डिलीट सपोर्ट नहीं करती)
        if (targetCloud.provider === 'IMGBB' || targetCloud.provider === 'MEGA') {
            return res.status(400).json({ 
                success: false, 
                message: `${targetCloud.provider} अभी API के ज़रिए 'Bulk Wipe' सपोर्ट नहीं करता। कृपया उनके डैशबोर्ड से मैन्युअली डिलीट करें।` 
            });
        }

        res.status(400).json({ success: false, message: "इस प्रोवाइडर के लिए ऑटो-वाइप उपलब्ध नहीं है।" });

    } catch (error) {
        console.error("WIPE ERROR:", error);
        res.status(500).json({ success: false, message: "Wipe प्रक्रिया फेल हो गई: " + error.message });
    }
});

// ==========================================
// 💸 32.5 STUDIO PAYOUT / WITHDRAWAL LOGIC
// ==========================================
app.post('/api/auth/request-withdrawal', authenticateToken, async (req, res) => {
    try {
        if (req.user.role !== 'STUDIO') return res.json({ success: false, message: "Only Studios can withdraw funds." });
        const { amount, upiId } = req.body;
        
        const studio = await Studio.findOne({ mobile: req.user.mobile });
        const wallet = studio.wallet || {};
        const revenue = wallet.revenue || 0;

        if (amount > revenue) return res.json({ success: false, message: "Insufficient revenue balance." });
        if (amount < 500) return res.json({ success: false, message: "Minimum withdrawal is ₹500." });

        // Deduct from revenue
        wallet.revenue -= amount;
        wallet.history.unshift({
            action: `Withdrawal Requested to ${upiId}`,
            amount: `-₹${amount}`,
            date: new Date().toLocaleDateString('en-IN', {timeZone: 'Asia/Kolkata'}),
            type: "debit"
        });
        await Studio.updateOne({ _id: studio._id }, { $set: { wallet } }, { strict: false });

        await WithdrawalRequest.create({
            studioMobile: studio.mobile,
            studioName: studio.studioName,
            amount, upiId
        });

        res.json({ success: true, message: "Withdrawal request submitted successfully!", wallet });
    } catch(e) {
        res.status(500).json({ success: false, message: "Server error" });
    }
});

// ✅ GET ALL WITHDRAWAL REQUESTS (For Admin Dashboard)
app.get('/api/auth/get-withdrawals', authenticateToken, async (req, res) => {
    try {
        if (req.user.role !== 'ADMIN' && req.user.role !== 'OWNER') return res.json({ success: false, message: "Unauthorized" });
        
        const requests = await WithdrawalRequest.find().sort({ requestedAt: -1 });
        res.json({ success: true, data: requests });
    } catch(e) {
        res.status(500).json({ success: false, message: "Server error" });
    }
});

// ✅ PROCESS WITHDRAWAL REQUEST (Admin Approves/Rejects)
app.post('/api/auth/process-withdrawal', authenticateToken, async (req, res) => {
    try {
        if (req.user.role !== 'ADMIN' && req.user.role !== 'OWNER') return res.json({ success: false, message: "Unauthorized" });
        
        const { id, action } = req.body; // action: 'Approved' or 'Rejected'
        
        const request = await WithdrawalRequest.findById(id);
        if (!request) return res.json({ success: false, message: "Request not found." });
        if (request.status !== 'Pending') return res.json({ success: false, message: "Already processed." });

        request.status = action;
        request.processedAt = new Date();
        await request.save();

        // ⚠️ अगर एडमिन ने रिजेक्ट (Reject) कर दिया, तो स्टूडियो को पैसे वापस लौटा दो
        if (action === 'Rejected') {
            const studio = await Studio.findOne({ mobile: request.studioMobile });
            if (studio) {
                let wallet = studio.wallet || { revenue: 0, history: [] };
                wallet.revenue += request.amount;
                wallet.history.unshift({
                    action: `Withdrawal Rejected (Refunded)`,
                    amount: `+₹${request.amount}`,
                    date: new Date().toLocaleDateString('en-IN', {timeZone: 'Asia/Kolkata'}),
                    type: "credit"
                });
                await Studio.updateOne({ _id: studio._id }, { $set: { wallet } }, { strict: false });
            }
        }

        res.json({ success: true, message: `Payout marked as ${action}!` });
    } catch(e) {
        res.status(500).json({ success: false, message: "Server error" });
    }
});

// ✅ GET STUDIO PAYOUT HISTORY (For Studio Dashboard)
app.get('/api/auth/my-payouts', authenticateToken, async (req, res) => {
    try {
        if (req.user.role !== 'STUDIO') return res.json({ success: false, message: "Unauthorized" });
        
        const myRequests = await WithdrawalRequest.find({ studioMobile: req.user.mobile }).sort({ requestedAt: -1 });
        res.json({ success: true, data: myRequests });
    } catch(e) {
        res.status(500).json({ success: false, message: "Server error" });
    }
});

// ==============================================================
// ✨ SMART ALBUM SELECTIONS (GOD VIEW) FOR ADMIN
// ==============================================================
app.get('/api/auth/admin-get-all-selections', authenticateToken, async (req, res) => {
    try {
        // Sirf Admin ya Owner ko access milega
        if (req.user.role !== 'ADMIN' && req.user.role !== 'OWNER') {
            return res.json({ success: false, message: "Unauthorized Access!" });
        }

        // Agar tumhara Selection ka Mongoose Model hai, toh ye query chalegi
        // Agar Model ka naam kuch aur hai (jaise AlbumSelection), toh usey yahan replace kar lena
        const MongooseModel = mongoose.models.Selection || mongoose.models.AlbumSelection;

        if (!MongooseModel) {
            // Agar Model nahi bana hai, toh UI crash rokne ke liye khali array bhej do
            return res.json({ success: true, data: [] });
        }

        const allSelections = await MongooseModel.find().sort({ createdAt: -1 });
        res.json({ success: true, data: allSelections });

    } catch (error) {
        console.error("God View Fetch Error:", error);
        res.status(500).json({ success: false, message: "Failed to fetch selections", data: [] });
    }
});

// ==========================================
// ⏰ 33. CRON JOB: AUTO-CONFIRM SPLIT AFTER 72 HOURS
// ==========================================
cron.schedule('0 * * * *', async () => {
    console.log('🤖 Running 72-Hour Auto-Confirm Check...');
    const seventyTwoHoursAgo = new Date(Date.now() - 72 * 60 * 60 * 1000);

    try {
        const expiredProjects = await AlbumSelection.find({
            status: 'Submitted',
            finalSubmissionDate: { $lte: seventyTwoHoursAgo },
            isSplitRequested: false // Jo split mode mein nahi gaye unhe confirm karo
        });

        for (let proj of expiredProjects) {
            proj.status = 'Confirmed';
            await proj.save();
            console.log(`✅ Project ${proj.folderName} auto-confirmed after 72h window.`);
        }
    } catch (err) { console.error('Cron Error:', err.message); }
});

// ✅ REVISED CRON JOB (Auto-Delete from Cloud & DB)
cron.schedule('0 0 * * *', async () => { // यह हर रात 12 बजे चलेगा
    console.log('🤖 Running Daily Expiry Cleanup...');
    try {
        const now = new Date();
        // 1. वो सारे प्रोजेक्ट्स निकालो जो एक्सपायर हो गए हैं
        const expiredProjects = await AlbumSelection.find({ 
            'images.expiryDate': { $lt: now } 
        });

        // 🛡️ Protected URLs (unlocked / saved to user folders) are never stripped
        const protectedUrls = await getProtectedMediaUrls();

        for (let proj of expiredProjects) {
            // 2. Cloudinary/S3 से डिलीट करने का कोड (ऊपर दी गई 'wipe-cloud' वाली logic जैसा)
            // यहाँ आप अपनी delete-specific-data वाली logic का इस्तेमाल करेंगे
            
            // 3. डेटाबेस से इमेजेस हटा दें (protected URLs skip)
            proj.images = proj.images.filter(img => new Date(img.expiryDate) > now && !protectedUrls.has(img.url));
            await proj.save();
            console.log(`✅ Cleaned expired media for project: ${proj.folderName}`);
        }
    } catch (err) { console.error('Cron Error:', err.message); }
});

// ==========================================
// ⏰ QR SESSION FOLLOW-UP REMINDERS (Every 6 Hours)
// ==========================================
cron.schedule('0 */6 * * *', async () => {
    console.log('🤖 Running QR Session Reminder Check...');
    const now = new Date();
    const oneDayMs = 24 * 60 * 60 * 1000;

    try {
        const activeSessions = await QrSession.find({
            isActive: true,
            expiresAt: { $gt: now },
            'uploadedPhotos.0': { $exists: true }
        });

        for (const session of activeSessions) {
            let changed = false;
            const hoursToExpiry = (new Date(session.expiresAt) - now) / oneDayMs;

            for (const user of session.registeredUsers) {
                if (user.hasViewed === true) continue;

                const reminderCount = user.reminderCount || 0;
                const hoursSinceNotify = user.lastNotifiedAt
                    ? (now - new Date(user.lastNotifiedAt)) / oneDayMs
                    : Infinity;

                if (reminderCount === 1 && hoursSinceNotify >= 1) {
                    // 24-hour follow-up reminder
                    await notifyQrSessionUser(
                        session,
                        user,
                        '⏰ Your Event Photos Are Still Waiting!',
                        `Hi! Your photos for ${session.title} are safely stored and waiting. Open Snevio, scan your face, and claim your memories. ✨`
                    );
                    user.reminderCount = 2;
                    user.lastNotifiedAt = now;
                    changed = true;
                } else if (reminderCount < 3 && hoursToExpiry <= 1) {
                    // Final "expiring soon" reminder
                    await notifyQrSessionUser(
                        session,
                        user,
                        '🚨 Last Call: Photos Expire in Under 24 Hours!',
                        `Don't miss out — access to your ${session.title} photos ends within 24 hours. Scan your face in Snevio now to save them forever. ⏳`
                    );
                    user.reminderCount = 3;
                    user.lastNotifiedAt = now;
                    changed = true;
                }
            }

            if (changed) {
                await session.save();
                console.log(`📸 QR reminders sent for session ${session.sessionId}`);
            }
        }
    } catch (err) { console.error('QR Reminder Cron Error:', err.message); }
});

// ==========================================
// 🗑️ DELETE SPECIFIC IMAGE FROM SMART ALBUM
// ==========================================
app.post('/api/auth/delete-selection-image', authenticateToken, async (req, res) => {
    try {
        const { projectId, fileUrl } = req.body;
        const project = await AlbumSelection.findById(projectId);
        
        if (!project) return res.json({ success: false, message: "Project not found" });

        // Filter out the image from both arrays
        project.images = project.images.filter(img => img.url !== fileUrl);
        if (project.allImages) {
            project.allImages = project.allImages.filter(url => url !== fileUrl);
        }

        await project.save();
        res.json({ success: true, message: "Image deleted successfully from Smart Album" });
    } catch (error) {
        console.error("Delete Selection Image Error:", error);
        res.status(500).json({ success: false, message: "Server error deleting image" });
    }
});

// ==========================================
// 👑 GOD MODE: ADMIN FORCE UPDATE SMART ALBUM
// ==========================================
app.post('/api/auth/admin-force-update-album', authenticateToken, async (req, res) => {
    try {
        if (req.user.role !== 'ADMIN' && req.user.role !== 'OWNER') {
            return res.json({ success: false, message: "Unauthorized Action" });
        }
        
        const { projectId, images, allImages, isFrozen } = req.body;
        
        await AlbumSelection.findByIdAndUpdate(projectId, {
            $set: { 
                images: images, 
                allImages: allImages, 
                isFrozen: isFrozen,
                status: isFrozen ? 'Confirmed' : 'Pending' // Agar admin ne lock kiya to Confirm mark kar do
            }
        }, { strict: false });

        res.json({ success: true, message: "Album updated permanently!" });
    } catch (error) {
        console.error("Force Update Error:", error);
        res.status(500).json({ success: false, message: "Server error during album update." });
    }
});

// ==========================================
// 🧹 GARBAGE COLLECTOR: ROLLBACK ORPHANED UPLOADS
// ==========================================
app.post('/api/auth/rollback-uploads', authenticateToken, async (req, res) => {
    try {
        const { fileUrls, cloudId } = req.body;
        
        if (!fileUrls || fileUrls.length === 0) {
            return res.json({ success: true, message: "No files to rollback." });
        }

        // 1. Get Target Cloud Config
        let targetCloud = null;
        if (cloudId) {
            targetCloud = await StorageConfig.findById(cloudId);
        } else {
            targetCloud = await StorageConfig.findOne({ isActive: true }); // Fallback
        }

        if (!targetCloud) return res.status(400).json({ success: false, message: "Cloud config not found." });

        // 🛡️ NEVER delete media that users have unlocked or saved to their folders
        const protectedUrls = await getProtectedMediaUrls();
        const safeUrls = (fileUrls || []).filter(u => !protectedUrls.has(u));
        const skippedCount = (fileUrls || []).length - safeUrls.length;
        if (skippedCount > 0) {
            console.log(`🛡️ Rollback skipped ${skippedCount} protected (unlocked/saved) file(s).`);
        }
        if (safeUrls.length === 0) {
            return res.json({ success: true, message: "All requested files are protected user media — nothing deleted.", skipped: skippedCount });
        }

        console.log(`🧹 ROLLBACK INITIATED: Trashing ${safeUrls.length} orphaned files from ${targetCloud.provider}...`);

        let deletedCount = 0;
        let freedSpaceGB = 0; // Approximate

        // 2. 🟢 CLOUDINARY ROLLBACK
        if (targetCloud.provider === 'CLOUDINARY') {
            cloudinary.config({ cloud_name: targetCloud.credentials.cloudName, api_key: targetCloud.credentials.apiKey, api_secret: targetCloud.credentials.apiSecret });
            
            for (let url of safeUrls) {
                try {
                    // Extract Public ID from Cloudinary URL (e.g., snevio_vault/1234_abc)
                    const splitUrl = url.split('/');
                    const fileWithExt = splitUrl[splitUrl.length - 1];
                    const folderName = splitUrl[splitUrl.length - 2];
                    const publicId = `${folderName}/${fileWithExt.split('.')[0]}`; // Remove extension
                    
                    await cloudinary.uploader.destroy(publicId);
                    deletedCount++;
                } catch(err) { console.log(`Failed to rollback Cloudinary file: ${url}`); }
            }
        } 
        // 3. 🟢 AWS S3 / CLOUDFLARE R2 / STORJ ROLLBACK
        else if (['AWS_S3', 'CLOUDFLARE_R2', 'STORJ'].includes(targetCloud.provider)) {
            const s3 = new AWS.S3({
                accessKeyId: targetCloud.credentials.apiKey, secretAccessKey: targetCloud.credentials.apiSecret, region: targetCloud.credentials.region || 'us-east-1',
                endpoint: targetCloud.provider === 'STORJ' ? 'https://gateway.storjshare.io' : (targetCloud.provider === 'CLOUDFLARE_R2' ? targetCloud.credentials.cloudName : undefined)
            });

            for (let url of safeUrls) {
                try {
                    // Extract Key from URL
                    const urlObj = new URL(url);
                    const fileKey = decodeURIComponent(urlObj.pathname.substring(1)); // removes leading slash
                    
                    await s3.deleteObject({ Bucket: targetCloud.credentials.bucketName, Key: fileKey }).promise();
                    deletedCount++;
                } catch(err) { console.log(`Failed to rollback S3 file: ${url}`); }
            }
        }
        // 4. 🔴 IMGBB (Brutal Truth: ImgBB API doesn't support deleting via normal URL easily without the specific delete_url provided at upload time)
        else if (targetCloud.provider === 'IMGBB') {
            console.log("⚠️ IMGBB does not support deleting files via URL. Orphaned files will remain on ImgBB.");
        }

        // Restore Storage Limits
        if (deletedCount > 0) {
            // Assuming average 5MB per file for rollback estimation if we don't have exact size
            freedSpaceGB = deletedCount * 0.005; 
            targetCloud.usedStorageGB = Math.max(0, targetCloud.usedStorageGB - freedSpaceGB);
            await targetCloud.save();
        }

        res.json({ success: true, message: `Rollback Complete. Destroyed ${deletedCount} ghost files.` });
    } catch (error) {
        console.error("Rollback Error:", error);
        res.status(500).json({ success: false, message: "Failed to rollback uploads." });
    }
});

// ✅ UPDATE USER PROFILE API (Fixed for 404 Route & Schema)
app.post('/api/auth/update-profile', authenticateToken, async (req, res) => {
    try {
        const { mobile, name, email, location, profileImage } = req.body;

        if (!mobile) {
            return res.status(400).json({ success: false, message: 'Mobile number is required' });
        }

        // 🔍 Both USER and STUDIO profiles can be updated via this route
        let updatedAccount = null;

        if (req.user.role === 'STUDIO') {
            updatedAccount = await Studio.findOneAndUpdate(
                { mobile: mobile },
                { $set: { ownerName: name, studioName: name, email: email, location: location, profileImage: profileImage } },
                { new: true, strict: false } // 👈 NAYA: strict false ensures DB doesn't crash on missing fields
            );
        } else {
            updatedAccount = await User.findOneAndUpdate(
                { mobile: mobile },
                { $set: { name: name, email: email, location: location, profileImage: profileImage } },
                { new: true, strict: false } // 👈 NAYA: strict false ensures DB doesn't crash
            );
        }

        if (!updatedAccount) {
            return res.status(404).json({ success: false, message: 'Account not found in database.' });
        }

        res.json({ 
            success: true, 
            message: 'Profile updated successfully!', 
            data: updatedAccount 
        });

    } catch (error) {
        console.error("Profile Update Error:", error);
        res.status(500).json({ success: false, message: 'Server error while updating profile.' });
    }
});

// ==========================================
// 🔔 NOTIFICATIONS API
// ==========================================
app.post('/api/auth/get-notifications', async (req, res) => {
    try {
        const notifications = await Notification.find({ mobile: req.body.mobile }).sort({ createdAt: -1 }).limit(20);
        res.json({ success: true, data: notifications });
    } catch (e) { res.status(500).json({ success: false, message: "Error fetching notifications" }); }
});

app.post('/api/auth/mark-notifications-read', async (req, res) => {
    try {
        await Notification.updateMany({ mobile: req.body.mobile, isRead: false }, { $set: { isRead: true } });
        res.json({ success: true });
    } catch (e) { res.status(500).json({ success: false }); }
});

// ==========================================
// 🎁 GIFT CARD REDEEM API
// ==========================================
app.post('/api/auth/redeem-gift-card', async (req, res) => {
    try {
        const { mobile, code } = req.body;
        const cleanCode = code.trim().toUpperCase();

        const gift = await GiftCard.findOne({ code: cleanCode, isActive: true });
        if (!gift) return res.json({ success: false, message: "❌ Invalid or Expired Gift Code!" });
        
        if (gift.usedBy.includes(mobile)) return res.json({ success: false, message: "⚠️ You have already redeemed this code!" });
        if (gift.usedBy.length >= gift.usageLimit) return res.json({ success: false, message: "❌ This Gift Code has reached its max usage limit!" });

        const account = await findAccount(mobile);
        if (!account) return res.json({ success: false, message: "Account not found" });

        let wallet = account.data.wallet || { coins: 0, history: [] };
        wallet.coins += gift.coins;
        
        const historyEntry = {
            action: `Redeemed Gift Card: ${cleanCode}`,
            amount: `+${gift.coins} Coins`,
            date: new Date().toLocaleDateString('en-IN', {timeZone: 'Asia/Kolkata'}),
            type: "credit"
        };
        wallet.history = [historyEntry, ...(wallet.history || [])];

        if (account.type === 'STUDIO') await Studio.updateOne({ mobile }, { $set: { wallet } }, { strict: false });
        else await User.updateOne({ mobile }, { $set: { wallet } }, { strict: false });

        // Update Gift Card state
        gift.usedBy.push(mobile);
        if (gift.usedBy.length >= gift.usageLimit) gift.isActive = false;
        await gift.save();

        res.json({ success: true, message: `🎉 Congratulations! ${gift.coins} Coins added to your Wallet.`, wallet });
    } catch (e) {
        console.error(e);
        res.status(500).json({ success: false, message: "Server Error redeeming gift card." });
    }
});

// ==========================================
// 🎭 FACE SCAN API (AWS REKOGNITION - Real Face Matching with QR Session Support)
// ==========================================
app.post('/api/face-scan', async (req, res) => {
    try {
        const { selfieImage, sessionId, mobile } = req.body;

        // Validate input
        if (!selfieImage) {
            return res.json({ success: false, message: 'No selfie image provided' });
        }

        console.log('🎭 Face scan request received - initiating AWS Rekognition');

        // Check if AWS credentials are configured
        if (!process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) {
            console.error('❌ AWS credentials not configured in .env file');
            return res.json({
                success: false,
                message: 'AWS credentials not configured. Please add AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY to .env file.'
            });
        }

        // Convert base64 selfie to buffer
        const selfieBuffer = base64ToBuffer(selfieImage);
        console.log('✅ Selfie converted to buffer, size:', selfieBuffer.length, 'bytes');

        // Step 1: Detect face in selfie using AWS Rekognition
        let selfieFaceDetails;
        try {
            const detectParams = {
                Image: { Bytes: selfieBuffer },
                Attributes: ['ALL']
            };

            console.log('🔍 Detecting face in selfie...');
            const detectResult = await rekognition.detectFaces(detectParams).promise();

            if (!detectResult.FaceDetails || detectResult.FaceDetails.length === 0) {
                console.log('❌ No face detected in selfie');
                return res.json({ success: false, message: 'No face detected in the uploaded image' });
            }

            selfieFaceDetails = detectResult.FaceDetails[0];
            console.log('✅ Face detected in selfie, confidence:', selfieFaceDetails.Confidence);
        } catch (awsError) {
            console.error('❌ AWS Rekognition detectFaces error:', awsError);
            return res.json({
                success: false,
                message: 'AWS Rekognition error during face detection: ' + awsError.message
            });
        }

        // Step 2: Determine photo scope (QR Session or Regular)
        const qrSessionsToScan = [];
        let allPhotoUrls = [];
        let useQrSession = false;

        if (sessionId) {
            // QR Session Mode: Only scan photos from this specific session
            console.log(`🎯 QR Session Mode: Scanning session ${sessionId}`);
            const session = await QrSession.findOne({ sessionId });

            if (!session) {
                return res.json({ success: false, message: 'Invalid session ID' });
            }

            if (new Date() > session.expiresAt) {
                return res.json({ success: false, message: 'This session has expired' });
            }

            if (!session.isActive) {
                return res.json({ success: false, message: 'This session is not active' });
            }

            useQrSession = true;
            qrSessionsToScan.push(session);
            console.log(`📸 Found ${session.uploadedPhotos.length} photos in QR session`);
        } else if (mobile) {
            // Auto-detect user's MOST RECENT active QR session only
            console.log(`🔍 Auto-detecting latest QR session for user ${mobile}`);
            const activeSessions = await QrSession.find({
                'registeredUsers.mobile': mobile,
                isActive: true,
                expiresAt: { $gt: new Date() }
            }).lean();

            // Pick the session the user registered into most recently
            // (falls back to session createdAt when registration time is missing)
            const regTime = (s) => {
                const ru = (s.registeredUsers || []).find(u => u.mobile === mobile);
                const t = ru && ru.registeredAt ? ru.registeredAt : s.createdAt;
                const ms = t ? new Date(t).getTime() : 0;
                return isNaN(ms) ? 0 : ms;
            };
            activeSessions.sort((a, b) => regTime(b) - regTime(a));
            const latestSession = activeSessions[0] || null;

            if (latestSession) {
                qrSessionsToScan.push(latestSession);
                useQrSession = true;
            }
            const qrPhotoCount = latestSession ? (latestSession.uploadedPhotos ? latestSession.uploadedPhotos.length : 0) : 0;
            console.log(`📸 Latest QR session: ${latestSession ? latestSession.sessionId : 'none'} with ${qrPhotoCount} photos (${activeSessions.length} active sessions found)`);
        }

        // Regular mode - query User/Studio uploadedData.
        // Skipped only when locked to a specific QR session; otherwise regular
        // folder photos are always included alongside any QR session photos.
        if (!sessionId) {
            console.log('📊 Regular Mode: Querying recent photos from database (last 3 months)...');

            const users = await User.find({}).select('mobile uploadedData name').lean();
            const studios = await Studio.find({}).select('mobile uploadedData ownerName').lean();

            const allAccounts = [...users, ...studios];

            // Extract photo URLs from uploadedData
            for (const account of allAccounts) {
                const uploadedData = account.uploadedData || [];
                if (Array.isArray(uploadedData)) {
                    for (const folder of uploadedData) {
                        if (folder && folder.files && Array.isArray(folder.files)) {
                            for (const fileUrl of folder.files) {
                                allPhotoUrls.push({
                                    url: fileUrl,
                                    folderName: folder.folderName || 'Unknown',
                                    clientMobile: account.mobile,
                                    clientName: account.name || account.ownerName || 'Unknown'
                                });
                            }
                        }
                        // Also check subfolders
                        if (folder && folder.subFolders && Array.isArray(folder.subFolders)) {
                            for (const subFolder of folder.subFolders) {
                                if (subFolder.files && Array.isArray(subFolder.files)) {
                                    for (const fileUrl of subFolder.files) {
                                        allPhotoUrls.push({
                                            url: fileUrl,
                                            folderName: folder.folderName || 'Unknown',
                                            subFolderName: subFolder.name || '',
                                            clientMobile: account.mobile,
                                            clientName: account.name || account.ownerName || 'Unknown'
                                        });
                                    }
                                }
                            }
                        }
                    }
                }
            }

            console.log(`📸 Found ${allPhotoUrls.length} photos in database`);
        }

        // Check if any photos exist in database
        if (allPhotoUrls.length === 0 && qrSessionsToScan.length === 0) {
            console.log('⚠️  No photos found in database to compare against');
            return res.json({
                success: true,
                message: 'No photos found in database to compare against. Please upload some photos first.',
                matchedPhotos: [],
                totalMatches: 0,
                processedPhotos: 0,
                hasPhotos: false
            });
        }

        const matchedPhotos = [];
        let processedCount = 0;

        // Similarity threshold: 85% for QR session photos (privacy), 70% for regular photos
        console.log(`🎯 Using similarity threshold: 85% for QR session photos, 70% for regular photos`);

        // Step 3a: Scan QR sessions (Rekognition Collections fast path + compareFaces fallback)
        for (const session of qrSessionsToScan) {
            try {
                const result = await scanQrSessionFaces(session, selfieBuffer);
                matchedPhotos.push(...result.matches);
                processedCount += result.processed;
            } catch (err) {
                console.error(`❌ Error scanning QR session ${session.sessionId}:`, err.message);
            }
        }

        // Step 3b: Compare selfie face with each regular photo (batches of 5)
        const photosToProcess = allPhotoUrls.slice(0, 50);
        console.log(`🔍 Processing ${photosToProcess.length} regular photos for face comparison`);
        const REGULAR_CONCURRENCY = 5;
        for (let i = 0; i < photosToProcess.length; i += REGULAR_CONCURRENCY) {
            const batch = photosToProcess.slice(i, i + REGULAR_CONCURRENCY);
            const results = await Promise.all(batch.map(async (photo) => {
                try {
                    // Download image from URL
                    const photoBuffer = await downloadImageFromUrl(photo.url);

                    if (!photoBuffer) {
                        console.log(`⏭️  Skipping failed download: ${photo.url}`);
                        return null;
                    }

                    // Compare faces using AWS Rekognition
                    const compareResult = await rekognition.compareFaces({
                        SourceImage: { Bytes: selfieBuffer },
                        TargetImage: { Bytes: photoBuffer },
                        SimilarityThreshold: 70
                    }).promise();

                    if (compareResult.FaceMatches && compareResult.FaceMatches.length > 0) {
                        const similarity = compareResult.FaceMatches[0].Similarity;
                        console.log(`✅ Match found: ${photo.url} - Similarity: ${similarity}%`);
                        return {
                            url: photo.url,
                            folderName: photo.folderName,
                            subFolderName: photo.subFolderName || '',
                            confidence: Math.round(similarity),
                            sessionId: null,
                            sessionTitle: null
                        };
                    }
                } catch (error) {
                    console.error(`❌ Error processing photo ${photo.url}:`, error.message);
                }
                return null;
            }));
            for (const r of results) if (r) matchedPhotos.push(r);
            processedCount += batch.length;
            console.log(`🔄 Processed ${processedCount} photos so far`);
        }

        // Hide photos the user has already saved to any of their folders
        if (mobile) {
            try {
                const me = await User.findOne({ mobile }).select('uploadedData').lean();
                const savedUrls = new Set();
                const myData = Array.isArray(me?.uploadedData) ? me.uploadedData : [];
                for (const folder of myData) {
                    if (!folder || typeof folder !== 'object') continue;
                    for (const f of (folder.files || [])) savedUrls.add(typeof f === 'string' ? f : (f && f.url));
                    for (const sf of (folder.subFolders || [])) {
                        for (const f of ((sf && sf.files) || [])) savedUrls.add(typeof f === 'string' ? f : (f && f.url));
                    }
                }
                const before = matchedPhotos.length;
                for (let i = matchedPhotos.length - 1; i >= 0; i--) {
                    if (matchedPhotos[i].url && savedUrls.has(matchedPhotos[i].url)) matchedPhotos.splice(i, 1);
                }
                if (before !== matchedPhotos.length) {
                    console.log(`🧹 Filtered ${before - matchedPhotos.length} already-saved photos for ${mobile}`);
                }
            } catch (dedupeErr) {
                console.error('⚠️ Saved-URL dedupe failed (non-fatal):', dedupeErr.message);
            }
        }

        // Sort by confidence (highest first)
        matchedPhotos.sort((a, b) => b.confidence - a.confidence);

        // Return top 20 matches
        const topMatches = matchedPhotos.slice(0, 20);

        console.log(`✅ Face scan completed - found ${topMatches.length} matches`);

        res.json({
            success: true,
            message: 'Face scan completed successfully',
            matchedPhotos: topMatches,
            totalMatches: topMatches.length,
            processedPhotos: processedCount,
            useQrSession: useQrSession
        });

    } catch (error) {
        console.error('Face scan error:', error);
        res.status(500).json({ success: false, message: 'Error processing face scan: ' + error.message });
    }
});

// ==========================================
// 🎯 QR SESSION ROUTES (For Event Photography)
// ==========================================

// Helper: Generate unique session ID
const generateSessionId = () => {
    return 'QR-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).substring(2, 8).toUpperCase();
};

// 1. Create QR Session (Studio/Admin only)
app.post('/api/qr-session/create', authenticateToken, async (req, res) => {
    try {
        // Only Studio and Admin can create sessions
        if (req.user.role !== 'STUDIO' && req.user.role !== 'ADMIN' && req.user.role !== 'OWNER') {
            return res.json({ success: false, message: 'Unauthorized. Only Studio/Admin can create QR sessions.' });
        }

        const { title, expiresAt, maxDownloads, venueName, latitude, longitude, startTime, endTime, isPublic } = req.body;

        if (!title) {
            return res.json({ success: false, message: 'Title is required' });
        }

        if (!expiresAt) {
            return res.json({ success: false, message: 'Expiry date is required' });
        }

        const sessionId = generateSessionId();
        const studioName = req.user.role === 'STUDIO' ? req.user.studioName : 'Admin';

        const newSession = await QrSession.create({
            sessionId,
            studioId: req.user.mobile,
            studioName,
            title,
            expiresAt: new Date(expiresAt),
            maxDownloads: maxDownloads || 10,
            isActive: true,
            venueName: venueName || '',
            latitude: latitude != null && latitude !== '' ? Number(latitude) : null,
            longitude: longitude != null && longitude !== '' ? Number(longitude) : null,
            startTime: startTime ? new Date(startTime) : null,
            endTime: endTime ? new Date(endTime) : null,
            isPublic: isPublic === true || isPublic === 'true'
        });

        console.log(`✅ QR Session created: ${sessionId} by ${req.user.mobile}`);

        res.json({
            success: true,
            message: 'QR session created successfully',
            session: newSession,
            qrLink: `/?qrSession=${sessionId}`
        });

    } catch (error) {
        console.error('QR Session creation error:', error);
        res.status(500).json({ success: false, message: 'Error creating QR session: ' + error.message });
    }
});

// 2. Register Face Angles to QR Session
app.post('/api/qr-session/:sessionId/register-face', async (req, res) => {
    try {
        const { sessionId } = req.params;
        const { mobile, email, name, faceAngles } = req.body;

        if (!mobile || !faceAngles || !faceAngles.center) {
            return res.json({ success: false, message: 'Mobile and center face angle are required' });
        }

        // Find session
        const session = await QrSession.findOne({ sessionId });
        if (!session) {
            return res.json({ success: false, message: 'Invalid session ID' });
        }

        // Check if session is expired
        if (new Date() > session.expiresAt) {
            return res.json({ success: false, message: 'This session has expired' });
        }

        // Check if user already registered
        const existingUser = session.registeredUsers.find(u => u.mobile === mobile);
        if (existingUser) {
            // Update existing user's face angles
            existingUser.faceAngles = faceAngles;
            existingUser.name = name || existingUser.name;
            existingUser.email = email || existingUser.email;
            await session.save();
            console.log(`✅ Updated face angles for ${mobile} in session ${sessionId}`);
        } else {
            // Register new user
            session.registeredUsers.push({
                userId: req.body.userId || null,
                mobile,
                email: email || '',
                name: name || '',
                faceAngles,
                registeredAt: new Date()
            });
            await session.save();
            console.log(`✅ Registered ${mobile} to session ${sessionId}`);
        }

        res.json({
            success: true,
            message: 'Face angles registered successfully',
            sessionId: session.sessionId,
            sessionTitle: session.title
        });

    } catch (error) {
        console.error('QR Session face registration error:', error);
        res.status(500).json({ success: false, message: 'Error registering face: ' + error.message });
    }
});

// 3. Upload Photos to QR Session
app.post('/api/qr-session/:sessionId/upload', authenticateToken, async (req, res) => {
    try {
        const { sessionId } = req.params;
        const { photoUrls } = req.body;

        if (!photoUrls || !Array.isArray(photoUrls) || photoUrls.length === 0) {
            return res.json({ success: false, message: 'Photo URLs are required' });
        }

        // Find session
        const session = await QrSession.findOne({ sessionId });
        if (!session) {
            return res.json({ success: false, message: 'Invalid session ID' });
        }

        // Verify studio/admin ownership
        if (session.studioId !== req.user.mobile && req.user.role !== 'ADMIN' && req.user.role !== 'OWNER') {
            return res.json({ success: false, message: 'Unauthorized. Only session creator can upload photos.' });
        }

        // Ensure AWS Rekognition collection exists (best-effort — upload still works without it)
        if (!session.rekognitionCollectionId) {
            try {
                session.rekognitionCollectionId = await ensureQrCollection(sessionId);
            } catch (collectionErr) {
                console.error(`⚠️ Failed to create Rekognition collection for ${sessionId}:`, collectionErr.message);
            }
        }

        // Add photos to session (photoKey is ExternalImageId-safe: [a-zA-Z0-9_.\-:]+)
        const baseKey = `p${Date.now().toString(36)}`;
        const newPhotos = photoUrls.map((url, i) => ({
            url,
            photoKey: `${baseKey}_${i}`,
            indexed: false,
            uploadedAt: new Date()
        }));

        session.uploadedPhotos.push(...newPhotos);
        await session.save();

        console.log(`✅ Uploaded ${photoUrls.length} photos to session ${sessionId}`);

        res.json({
            success: true,
            message: 'Photos uploaded successfully',
            totalPhotos: session.uploadedPhotos.length,
            indexing: !!session.rekognitionCollectionId
        });

        // Background face indexing (fire-and-forget, batches of 5)
        if (session.rekognitionCollectionId) {
            indexQrSessionPhotos(sessionId, session.rekognitionCollectionId, newPhotos.map(p => ({ photoKey: p.photoKey, url: p.url })))
                .catch(err => console.error(`❌ Background face indexing failed for ${sessionId}:`, err.message));
        }

    } catch (error) {
        console.error('QR Session photo upload error:', error);
        res.status(500).json({ success: false, message: 'Error uploading photos: ' + error.message });
    }
});

// 4. Get QR Session Details (for Studio/Admin)
app.post('/api/qr-session/:sessionId/details', authenticateToken, async (req, res) => {
    try {
        const { sessionId } = req.params;

        const session = await QrSession.findOne({ sessionId });
        if (!session) {
            return res.json({ success: false, message: 'Session not found' });
        }

        // Verify ownership
        if (session.studioId !== req.user.mobile && req.user.role !== 'ADMIN' && req.user.role !== 'OWNER') {
            return res.json({ success: false, message: 'Unauthorized' });
        }

        res.json({
            success: true,
            session
        });

    } catch (error) {
        console.error('QR Session details error:', error);
        res.status(500).json({ success: false, message: 'Error fetching session details: ' + error.message });
    }
});

// 5. List All QR Sessions (for Studio/Admin)
app.post('/api/qr-session/list', authenticateToken, async (req, res) => {
    try {
        const sessions = await QrSession.find({ studioId: req.user.mobile })
            .sort({ createdAt: -1 })
            .lean();

        res.json({
            success: true,
            sessions
        });

    } catch (error) {
        console.error('QR Session list error:', error);
        res.status(500).json({ success: false, message: 'Error listing sessions: ' + error.message });
    }
});

// 6. Notify Registered Users (Studio/Admin only)
app.post('/api/qr-session/:sessionId/notify-users', authenticateToken, async (req, res) => {
    try {
        const { sessionId } = req.params;

        // Only Studio and Admin can notify
        if (req.user.role !== 'STUDIO' && req.user.role !== 'ADMIN' && req.user.role !== 'OWNER') {
            return res.json({ success: false, message: 'Unauthorized. Only Studio/Admin can notify users.' });
        }

        const session = await QrSession.findOne({ sessionId });
        if (!session) {
            return res.json({ success: false, message: 'Session not found' });
        }

        // Verify ownership (Studio owner or Admin)
        if (session.studioId !== req.user.mobile && req.user.role !== 'ADMIN' && req.user.role !== 'OWNER') {
            return res.json({ success: false, message: 'Unauthorized. Only session creator can notify users.' });
        }

        const registeredUsers = session.registeredUsers || [];

        if (registeredUsers.length === 0) {
            return res.json({ success: true, notifiedCount: 0, message: 'No guests have scanned this QR yet.' });
        }

        const unviewedUsers = registeredUsers.filter(u => u.hasViewed !== true);

        if (unviewedUsers.length === 0) {
            return res.json({ success: true, notifiedCount: 0, message: 'All guests have already viewed the photos.' });
        }

        const title = '📸 Your Event Photos Are Ready!';
        const message = `Great news! Photos from ${session.title} have been uploaded. Scan your face in Snevio to view & download your memories.`;

        for (const user of unviewedUsers) {
            await notifyQrSessionUser(session, user, title, message);
            user.lastNotifiedAt = new Date();
            user.reminderCount = (user.reminderCount || 0) + 1;
        }

        await session.save();

        console.log(`✅ Notified ${unviewedUsers.length} users for session ${sessionId}`);

        res.json({
            success: true,
            notifiedCount: unviewedUsers.length,
            message: `Notifications sent to ${unviewedUsers.length} registered users.`
        });

    } catch (error) {
        console.error('QR Session notify-users error:', error);
        res.status(500).json({ success: false, message: 'Error notifying users: ' + error.message });
    }
});

// 7. Mark User as Viewed (stops future reminders for that user)
app.post('/api/qr-session/:sessionId/mark-viewed', async (req, res) => {
    try {
        const { sessionId } = req.params;
        const { mobile } = req.body;

        if (!mobile) {
            return res.json({ success: false, message: 'Mobile is required' });
        }

        const session = await QrSession.findOne({ sessionId });
        if (!session) {
            return res.json({ success: false, message: 'Session not found' });
        }

        const user = session.registeredUsers.find(u => u.mobile === mobile);
        if (!user) {
            return res.json({ success: false, message: 'User not registered in this session' });
        }

        user.hasViewed = true;
        await session.save();

        res.json({ success: true, message: 'Marked as viewed' });

    } catch (error) {
        console.error('QR Session mark-viewed error:', error);
        res.status(500).json({ success: false, message: 'Error marking viewed: ' + error.message });
    }
});

// 8. Delete QR Session (Studio owner or Admin only)
app.delete('/api/qr-session/:sessionId', authenticateToken, async (req, res) => {
    try {
        // Only Studio and Admin can delete sessions
        if (req.user.role !== 'STUDIO' && req.user.role !== 'ADMIN' && req.user.role !== 'OWNER') {
            return res.json({ success: false, message: 'Unauthorized. Only Studio/Admin can delete QR sessions.' });
        }

        const { sessionId } = req.params;
        const session = await QrSession.findOne({ sessionId });
        if (!session) {
            return res.json({ success: false, message: 'Session not found' });
        }

        // Verify ownership (Studio owner or Admin)
        if (session.studioId !== req.user.mobile && req.user.role !== 'ADMIN' && req.user.role !== 'OWNER') {
            return res.json({ success: false, message: 'Unauthorized. Only session creator can delete this session.' });
        }

        // Best-effort cleanup of the AWS Rekognition collection
        if (session.rekognitionCollectionId) {
            try {
                await rekognition.deleteCollection({ CollectionId: session.rekognitionCollectionId }).promise();
                console.log(`🗑️ Deleted Rekognition collection: ${session.rekognitionCollectionId}`);
            } catch (collectionErr) {
                console.error(`⚠️ Failed to delete Rekognition collection ${session.rekognitionCollectionId}:`, collectionErr.message);
            }
        }

        await QrSession.deleteOne({ sessionId });
        console.log(`✅ QR Session deleted: ${sessionId}`);

        res.json({ success: true, message: 'QR session deleted' });

    } catch (error) {
        console.error('QR Session delete error:', error);
        res.status(500).json({ success: false, message: 'Error deleting session: ' + error.message });
    }
});

// 9. Public Live Events (no auth — safe public fields only)
app.get('/api/qr-session/live-events', async (req, res) => {
    try {
        const now = new Date();
        const sessions = await QrSession.find({
            isPublic: true,
            $or: [
                { endTime: { $gt: now } },
                { expiresAt: { $gt: now } }
            ]
        })
        .sort({ startTime: 1 })
        .lean();

        // Enrich with Studio info (studioId stores the studio's mobile number)
        const studioIds = [...new Set(sessions.map(s => s.studioId).filter(Boolean))];
        const studioNames = [...new Set(sessions.map(s => s.studioName).filter(Boolean))];
        const [studiosByMobile, studiosByName] = await Promise.all([
            studioIds.length ? Studio.find({ mobile: { $in: studioIds } }).select('mobile studioName ownerName').lean() : [],
            studioNames.length ? Studio.find({ studioName: { $in: studioNames } }).select('mobile studioName ownerName').lean() : []
        ]);
        const studioByMobile = {};
        studiosByMobile.forEach(st => { if (st.mobile) studioByMobile[st.mobile] = st; });
        const studioByName = {};
        studiosByName.forEach(st => { if (st.studioName) studioByName[st.studioName] = st; });

        const events = sessions.map(s => {
            const studio = (s.studioId && studioByMobile[s.studioId]) || (s.studioName && studioByName[s.studioName]) || null;
            const displayName = s.studioName || (studio && (studio.studioName || studio.ownerName)) || '';
            const slug = displayName.trim().replace(/\s+/g, '-');
            const photos = Array.isArray(s.uploadedPhotos) ? s.uploadedPhotos : [];
            const regs = Array.isArray(s.registeredUsers) ? s.registeredUsers : [];
            const thumbs = photos.slice(0, 3)
                .map(p => (typeof p === 'string' ? p : (p && p.url) || ''))
                .filter(Boolean);
            return {
                sessionId: s.sessionId,
                title: s.title,
                venueName: s.venueName || '',
                latitude: s.latitude,
                longitude: s.longitude,
                startTime: s.startTime,
                endTime: s.endTime,
                studioName: displayName,
                studioSlug: slug ? encodeURIComponent(slug) : '',
                photoCount: photos.length,
                guestCount: regs.length,
                previewThumbs: thumbs
            };
        });

        res.json({ success: true, events });
    } catch (error) {
        console.error('Live events fetch error:', error);
        res.status(500).json({ success: false, message: 'Error fetching live events' });
    }
});

// 10. Web Push — VAPID public key + subscribe
app.get('/api/push/vapid-public-key', (req, res) => {
    res.json({ publicKey: process.env.VAPID_PUBLIC_KEY || '' });
});

app.post('/api/push/subscribe', async (req, res) => {
    try {
        const { mobile, subscription } = req.body || {};
        if (!mobile || !subscription) {
            return res.json({ success: false, message: 'mobile and subscription are required' });
        }
        await PushSubscription.findOneAndUpdate(
            { mobile },
            { mobile, subscription, updatedAt: new Date() },
            { upsert: true, new: true }
        );
        res.json({ success: true, message: 'Push subscription saved' });
    } catch (error) {
        console.error('❌ Push subscribe error:', error.message);
        res.status(500).json({ success: false, message: 'Error saving push subscription' });
    }
});

// 11. Save selected QR event photos into the user's folder (Public → Spotted by Snevio, Private → event folder)
app.post('/api/qr-session/:sessionId/save-to-folder', authenticateToken, async (req, res) => {
    try {
        const { sessionId } = req.params;
        const { photoUrls, mobile: bodyMobile } = req.body || {};
        const mobile = bodyMobile || (req.user && req.user.mobile);
        if (!mobile) return res.json({ success: false, message: 'Mobile required' });
        if (!Array.isArray(photoUrls) || photoUrls.length === 0) return res.json({ success: false, message: 'No photos selected' });

        const session = await QrSession.findOne({ sessionId });
        if (!session) return res.json({ success: false, message: 'QR session not found' });

        const regUser = (session.registeredUsers || []).find(u => u.mobile === mobile);
        if (!regUser) return res.json({ success: false, message: 'You are not registered for this event' });

        // Stop reminders for this user once photos are saved to their folder
        if (regUser.hasViewed !== true) {
            regUser.hasViewed = true;
            await session.save();
        }

        const isPublic = session.isPublic === true;
        const folderName = isPublic ? 'Spotted by Snevio' : ((session.title || 'Private Event').toString().slice(0, 60));

        const account = await User.findOne({ mobile });
        if (!account) return res.json({ success: false, message: 'User account not found' });

        let data = account.uploadedData;
        if (!Array.isArray(data)) data = (data && typeof data === 'object') ? Object.values(data) : [];
        if (!Array.isArray(data)) data = [];

        let folder = data.find(f => f && typeof f === 'object' && f.folderName === folderName);
        if (!folder) {
            folder = {
                folderName,
                files: [],
                subFolders: [],
                isDefault: false,
                downloadLimit: 0,
                downloadCount: 0,
                imageCost: 5,
                videoCost: 10,
                unlockValidity: '24 Hours',
                uploaderName: 'Snevio',
                uploaderRole: isPublic ? 'Snevio Official' : 'Private Event',
                isPrivateEvent: !isPublic,
                eventSessionId: sessionId
            };
            data.push(folder);
        }
        if (!Array.isArray(folder.files)) folder.files = [];

        const existing = new Set(folder.files.map(f => (typeof f === 'string' ? f : (f && f.url) || '')));
        const savedUrls = [];
        for (const url of photoUrls) {
            if (!url || existing.has(url)) continue;
            folder.files.push(url);
            existing.add(url);
            savedUrls.push(url);
        }

        // Persist via updateOne $set — uploadedData is a Mixed field and Mongoose
        // does not reliably track nested mutations on document.save()
        await User.updateOne(
            { _id: account._id },
            { $set: { uploadedData: data } },
            { strict: false }
        );

        res.json({ success: true, folderName, savedCount: savedUrls.length, savedUrls });
    } catch (error) {
        console.error('❌ QR save-to-folder error:', error.message);
        res.status(500).json({ success: false, message: 'Error saving photos to folder' });
    }
});

// 12. Save arbitrary matched photos (e.g. Face Scan results) into the user's own folder (default: "Snevio Photography")
app.post('/api/save-to-my-folder', authenticateToken, async (req, res) => {
    try {
        const { photoUrls, folderName, mobile: bodyMobile } = req.body || {};
        const mobile = bodyMobile || (req.user && req.user.mobile);
        if (!mobile) return res.json({ success: false, message: 'Mobile required' });
        if (!Array.isArray(photoUrls) || photoUrls.length === 0) return res.json({ success: false, message: 'No photos selected' });

        const targetFolderName = (folderName || 'Snevio Photography').toString().slice(0, 60);
        const isDefaultTarget = targetFolderName.trim().toLowerCase() === 'snevio photography';

        // Resolve account across User/Studio/Admin (same precedence as findAccount)
        const cleanId = getCleanMobile(mobile);
        const accountQuery = cleanId.includes('@') ? { email: cleanId } : { mobile: cleanId };
        let account = await User.findOne(accountQuery).lean();
        let AccountModel = User;
        if (!account) { account = await Studio.findOne(accountQuery).lean(); AccountModel = Studio; }
        if (!account) { account = await Admin.findOne(accountQuery).lean(); AccountModel = Admin; }
        if (!account) return res.json({ success: false, message: 'User account not found' });

        // Owner Dashboard "Default Pricing" is the source of truth for Snevio Photography
        const platformSettings = await PlatformSetting.findOne({ settingId: 'GLOBAL' }).lean().catch(() => null);
        const dp = platformSettings && platformSettings.defaultPricing ? platformSettings.defaultPricing : {};
        const imgCost = (typeof dp.imageCost === 'number' && dp.imageCost >= 0) ? dp.imageCost : 5;
        const vidCost = (typeof dp.videoCost === 'number' && dp.videoCost >= 0) ? dp.videoCost : 10;

        let data = account.uploadedData;
        if (!Array.isArray(data)) data = (data && typeof data === 'object') ? Object.values(data) : [];
        if (!Array.isArray(data)) data = [];

        // The Home screen merges the FIRST folder named "Snevio Photography" OR the
        // legacy "Stranger Photography" into the default folder — reuse that exact
        // folder so saved photos actually render (avoids invisible duplicates).
        let folder = isDefaultTarget
            ? data.find(f => f && typeof f === 'object' &&
                ['snevio photography', 'stranger photography'].includes((f.folderName || '').trim().toLowerCase()))
            : data.find(f => f && typeof f === 'object' && f.folderName === targetFolderName);
        if (!folder) {
            folder = {
                folderName: targetFolderName,
                files: [],
                subFolders: [],
                isDefault: isDefaultTarget,
                downloadLimit: 0,
                downloadCount: 0,
                imageCost: isDefaultTarget ? imgCost : 5,
                videoCost: isDefaultTarget ? vidCost : 10,
                unlockValidity: '24 Hours',
                uploaderName: 'Snevio',
                uploaderRole: 'Snevio Official'
            };
            data.push(folder);
        } else if (isDefaultTarget) {
            // Normalize legacy name, keep unlock costs synced with Owner Dashboard pricing,
            // and make sure the default folder is never expired/locked
            folder.folderName = targetFolderName;
            folder.imageCost = imgCost;
            folder.videoCost = vidCost;
            delete folder.expiryDate;
            delete folder.expiresAt;
            folder.isLocked = false;
        }
        if (!Array.isArray(folder.files)) folder.files = [];

        const existing = new Set(folder.files.map(f => (typeof f === 'string' ? f : (f && f.url) || '')));
        const savedUrls = [];
        for (const url of photoUrls) {
            if (!url || existing.has(url)) continue;
            folder.files.push(url);
            existing.add(url);
            savedUrls.push(url);
        }

        // Persist via updateOne $set — uploadedData is a Mixed field and Mongoose
        // does not reliably track nested mutations on document.save()
        await AccountModel.updateOne(
            { _id: account._id },
            { $set: { uploadedData: data } },
            { strict: false }
        );

        res.json({ success: true, folderName: targetFolderName, savedCount: savedUrls.length, savedUrls });
    } catch (error) {
        console.error('❌ save-to-my-folder error:', error.message);
        res.status(500).json({ success: false, message: 'Error saving photos: ' + error.message });
    }
});

// --- START SERVER ---
// 🛑 PURANA app.listen HATA DIYA, AB server.listen CHALEGA
server.listen(PORT, async () => {
    console.log(`🚀 Server (with Socket.io) running on port ${PORT}`);
});
 