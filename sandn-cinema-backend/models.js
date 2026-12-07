const mongoose = require('mongoose');

// --- 1. USER SCHEMA ---
const userSchema = new mongoose.Schema({
    name: { type: String, required: true },
    mobile: { type: String, required: true, unique: true },
    email: { type: String, required: true },
    password: { type: String, required: true },
    role: { type: String, default: 'USER' },
    
    // Tracking & Data
    addedBy: { type: String, default: 'SELF' }, 
    
    // UPGRADED: Mixed type allows flexible folder structures (including imageCost & videoCost)
    uploadedData: { type: mongoose.Schema.Types.Mixed, default: [] },
    
    // 🔥 NEW: 24-Hour Unlock Tracker (FOMO Logic)
    unlockedMedia: [{
        url: { type: String, required: true },
        unlockedAt: { type: Date, default: Date.now } // Jis time coin katega, wo time save hoga
    }],
    
    // Profile
    profileImage: String,
    gender: String,
    state: String,
    city: String,
    location: { lat: Number, long: Number }, 
    
    // 🪙 UPGRADED: Wallet & Coins (Structured for Monetization & Ads)
    wallet: {
        coins: { type: Number, default: 0 },
        history: [{ 
            action: String,       // e.g. "Watched Ad Video", "Unlocked File"
            amount: String,       // e.g. "+1 Coin", "-5 Coins"
            date: String,         // e.g. "21/03/2026"
            type: { type: String } // e.g. 'credit', 'debit', 'neutral'
        }],
        // ✅ NEW: To track which mini-events the user has already completed
        claimedEvents: [{ type: String }]
    },
    
    // ✅ NAYA: CLEAN & STRUCTURED SUBSCRIPTION LOGIC
    activePlan: {
        id: String,
        planName: String,
        type: { type: String, enum: ['PREMIUM', 'VIP'], default: 'PREMIUM' },
        validUntil: Date
    },
    
    // Security
    otp: String,
    otpExpires: Date,
    lastLogin: Date,
    
    joinedDate: { type: Date, default: Date.now }
});

// --- 2. STUDIO SCHEMA ---
const studioSchema = new mongoose.Schema({
    ownerName: { type: String, required: true },
    studioName: { type: String, required: true },
    mobile: { type: String, required: true, unique: true },
    email: { type: String, required: true },
    password: { type: String, required: true },
    role: { type: String, default: 'STUDIO' },
    
    // Tracking & Data
    addedBy: { type: String, default: 'SELF' },
    
    // UPGRADED: Mixed type to prevent Search API & 500 Crashes from schema conflicts
    uploadedData: { type: mongoose.Schema.Types.Mixed, default: [] },

    // Verification
    adhaarNumber: { type: String, default: "Pending" }, 
    isAdhaarVerified: { type: Boolean, default: false },
    ownerImage: String,
    
    // Details
    whatsapp: String,
    workPlace: String,
    experience: String,
    location: { lat: Number, long: Number }, 
    
    // Business
    rating: { type: Number, default: 0 },
    revenue: {
        current: { type: Number, default: 0 },
        total: { type: Number, default: 0 },
        history: [{ amount: Number, date: Date, status: String }]
    },
    
    // ✅ NAYA: CLEAN & STRUCTURED SUBSCRIPTION LOGIC
    activePlan: {
        id: String,
        planName: String,
        type: { type: String, enum: ['PREMIUM', 'VIP'], default: 'PREMIUM' },
        validUntil: Date
    },

    // ☁️ NEW: STORAGE LIMITS & PLANS FOR STUDIOS
    storagePlan: { type: String, default: 'FREE' },
    allocatedStorageGB: { type: Number, default: 5 }, // Default Free plan limit
    usedStorageGB: { type: Number, default: 0 },      // Actual data consumed by studio
    planExpiryDate: { type: Date, default: null },    // When the current plan expires
    autoDowngradeToFree: { type: Boolean, default: true }, // If true, CRON job will reset plan on expiry

    // Public mini-website profile (safe defaults for older studios)
    publicProfile: {
        tagline: { type: String, default: '' },
        bio: { type: String, default: '' },
        coverImage: { type: String, default: '' },
        logoUrl: { type: String, default: '' },
        city: { type: String, default: '' },
        mapsUrl: { type: String, default: '' },
        whatsappNumber: { type: String, default: '' },
        socialLinks: {
            instagram: { type: String, default: '' },
            youtube: { type: String, default: '' },
            website: { type: String, default: '' },
            externalPortfolio: { type: String, default: '' }
        },
        services: [{ title: String, price: String }],
        portfolioImages: { type: [String], default: [] },
        // 📝 Mini-Website "Recent Activity" posts/offers (shown when showActivity is on)
        posts: [{
            id: { type: String, default: '' },
            text: { type: String, default: '' },
            date: { type: String, default: '' },
            createdAt: { type: Date, default: Date.now }
        }],
        visibility: {
            showBio: { type: Boolean, default: true },
            showActivity: { type: Boolean, default: true },
            showPortfolio: { type: Boolean, default: true },
            showServices: { type: Boolean, default: true },
            showContactButtons: { type: Boolean, default: true },
            showSocialLinks: { type: Boolean, default: true }
        }
    },

    otp: String,
    otpExpires: Date,
    joinedDate: { type: Date, default: Date.now },

    // 📥 Booking leads from the public Mini-Website "Book a Shoot" inquiry form
    leads: [{
        name: { type: String, default: '' },
        phone: { type: String, default: '' },
        eventDate: { type: String, default: '' },
        eventType: { type: String, default: '' },
        message: { type: String, default: '' },
        createdAt: { type: Date, default: Date.now }
    }]
});
// --- 3. ADMIN SCHEMA ---
const adminSchema = new mongoose.Schema({
    name: String,
    mobile: { type: String, required: true, unique: true },
    email: String,
    password: { type: String, required: true },
    role: { type: String, default: 'ADMIN' },
    permissions: [String],
    logs: [{ action: String, time: Date }]
});

// --- 4. APP CONTENT ---
const contentSchema = new mongoose.Schema({
    type: { type: String, unique: true },
    text: String,
    lastUpdated: { type: Date, default: Date.now },
    history: [{ text: String, date: Date }]
});

// --- 5. BROADCAST/OFFER ---
const offerSchema = new mongoose.Schema({
    type: { type: String, enum: ['BROADCAST', 'OFFER'] },
    target: { type: String, enum: ['ALL', 'USER', 'STUDIO'] },
    title: String,
    message: String,
    code: String,
    expiry: Date,
    createdAt: { type: Date, default: Date.now }
});

// ==========================================
// 🚀 NAYE SCHEMAS (Database Tables)
// ==========================================

// --- 6. BOOKING SCHEMA (UPDATED FOR CART, EMERGENCY & PROPOSALS) ---
const bookingSchema = new mongoose.Schema({
    name: String,
    mobile: String,
    email: String, // Added for quick proposal emails
    startDate: String,
    endDate: String,
    type: String, // E.g., Wedding, Pre-Wedding, App Service, Emergency
    location: String,
    liveLocation: { lat: Number, long: Number }, // GPS location for Emergency
    eventPlaceName: String,
    amount: { type: Number }, // To track estimated cost
    
    // ✅ PARAMS FOR ADVANCED ROUTING
    isEmergency: { type: Boolean, default: false },
    reason: { type: String, default: '' }, // For Emergency context
    cartItems: { type: Array, default: [] }, // Store multiple selected services here
    providerTarget: { type: String, default: 'ADMIN' }, // Route to specific studio or admin
    
    // ✅ NEW: CUSTOM PROPOSAL SYSTEM (Admin sends, User accepts)
    proposal: {
        deliverables: { type: String, default: '' },
        totalPrice: { type: Number, default: 0 },
        advanceAmount: { type: Number, default: 0 },
        terms: { type: String, default: '' },
        expiryTime: { type: Date },
        isAccepted: { type: Boolean, default: false } // Becomes true when user pays advance
    },
    advancePaid: { type: Boolean, default: false },
    
    // ✅ NEW: REMINDERS FOR ADMIN
    reminders: [{ note: String, date: Date }],

    // ✅ NEW: Reason for Denial/Cancellation
    cancelReason: { type: String, default: '' },

    // Status Flow: Pending -> Accepted -> Pending Payment -> Confirmed -> Completed
    status: { type: String, default: 'Pending' }, 
    createdAt: { type: Date, default: Date.now } 
});

// --- 7. COLLAB REQUEST SCHEMA ---
const collabRequestSchema = new mongoose.Schema({
    name: { type: String, required: true },
    brand: { type: String, required: true },
    email: { type: String, required: true },
    status: { type: String, default: 'Pending' }, 
    createdAt: { type: Date, default: Date.now }
});

// --- 8. PLATFORM SETTINGS SCHEMA (Policies & Social Links) ---
const platformSettingSchema = new mongoose.Schema({
    settingId: { type: String, default: 'GLOBAL', unique: true }, 
    socialLinks: [{
        platform: String,
        url: String
    }],

    policies: {
        terms: { type: String, default: "User content will be safely managed..." },
        privacy: { type: String, default: "We do not sell data to 3rd parties..." },
        shipping: { type: String, default: "No physical products shipped..." },
        contact: { type: String, default: "Business Name: Snevio Cloud..." },
        bestForYou: { type: String, default: "We provide cinematic quality at best prices..." }
    },

    // 🚦 SMART CLOUD ROUTING & UPLOAD LOGIC (Upgraded for Admin Cloud & RAM Batch Limit)
    cloudRouting: {
        freeCloudId: String,
        freeMaxFileMB: Number,
        freeUploadLogic: { type: String, default: 'STREAM' }, // 'STREAM' or 'DIRECT'
        defaultFreeStorageGB: Number,
        
        paidCloudId: String,
        paidMaxFileMB: Number,
        paidUploadLogic: { type: String, default: 'DIRECT' }, // 'STREAM' or 'DIRECT'

        adminCloudId: String,          // 🔥 NEW: Admin's Personal Cloud
        adminMaxFileMB: Number,        // 🔥 NEW: Admin's Custom Size Limit
        adminUploadLogic: { type: String, default: 'DIRECT' }, // 🔥 NEW: Admin's Upload Method
        
        maxBatchSizeGB: { type: String, default: '1.5' } // 🔥 NEW: RAM Crash Protector Limit
    },

    // GLOBAL DEFAULT PRICING
    defaultPricing: {
        imageCost: { type: Number, default: 5 },
        videoCost: { type: Number, default: 10 }
    },
    
    // ✅ NEW: Real Money Coin Packages (from Admin Panel)
    coinPackages: { type: Array, default: [] },
    
    // ✅ NEW: Mini Events for Organic Growth (from Admin Panel)
    miniEvents: { type: Array, default: [] },

    // 📺 NEW: Video Tutorials for Help & Support section (Admin Managed)
    tutorials: [{
        title: String,
        description: String,
        duration: String,
        link: String
    }],
    
    // 👑 NAYA: User App Subscriptions (VIP/Premium)
    userSubPlans: { type: Array, default: [] },
    
    lastUpdated: { type: Date, default: Date.now }
});

// ✅ 9. APP SERVICES SCHEMA (UPDATED FOR DISCOUNTS)
const serviceSchema = new mongoose.Schema({
    title: { type: String, required: true },
    startingPrice: { type: Number, required: true },
    
    // ✅ NEW: Discount & Offers Logic
    discountPercentage: { type: Number, default: 0 }, 
    finalPrice: { type: Number }, // Backend will automatically calculate this
    offerText: { type: String, default: '' }, // e.g. "Diwali Special 20% Off!"
    
    imageUrl: { type: String, default: '' },
    shortDescription: { type: String, default: '' },
    fullDescription: { type: String, default: '' },
    features: { type: String, default: '' }, // Comma separated list
    isPopular: { type: Boolean, default: false }, // Tag for UI
    addedBy: { type: String, default: 'ADMIN' },
    createdAt: { type: Date, default: Date.now }
});

// --- 10. VACANCY SCHEMA (For Admin Controlled Jobs) ---
const vacancySchema = new mongoose.Schema({
    role: { type: String, required: true },       // e.g. Video Editor
    type: { type: String, required: true },       // e.g. Long Term / Short Term
    time: { type: String },                       // e.g. Full Time (10-7)
    salary: { type: String },                     // e.g. ₹20k - ₹35k
    urgent: { type: Boolean, default: false },
    description: { type: String },                // Optional extra details
    isActive: { type: Boolean, default: true },   // Admin can hide/show
    createdAt: { type: Date, default: Date.now }
});

// --- 11. SUBSCRIPTION PLAN SCHEMA (For Studio Cloud Storage) ---
const subscriptionPlanSchema = new mongoose.Schema({
    planName: { type: String, required: true },
    storageLimitGB: { type: Number, required: true },
    monthlyPrice: { type: Number, required: true }, 
    yearlyPrice: { type: Number },
    discountPercentage: { type: Number, default: 0 }, 
    offerText: { type: String, default: '' },
    features: [{ type: String }],
    isActive: { type: Boolean, default: true },
    createdAt: { type: Date, default: Date.now }
});

// --- 12. SMART ALBUM SELECTION SCHEMA (NEW) ---
const albumSelectionSchema = new mongoose.Schema({
    studioMobile: { type: String, required: true },
    studioName: { type: String, default: '' },
    uploaderName: { type: String, default: 'Snevio Partner' }, // 🔥 NAYA: Track who uploaded
    uploaderRole: { type: String, default: 'Studio Partner' }, // 🔥 NAYA: Admin vs Studio
    clientMobile: { type: String, required: true },
    clientEmail: { type: String, default: '' },
    folderName: { type: String, required: true },
    uploadReport: { type: mongoose.Schema.Types.Mixed, default: {} },
    cloudProvider: { type: String, default: 'CLOUDINARY' },

    storageConfigId: { type: mongoose.Schema.Types.ObjectId, ref: 'StorageConfig', default: null },

    // 🔥 NAYA: Missing Fields Added
    assignToStudio: { type: String, default: '' },
    allImages: [{ type: String }],
    mergedImages: [{ type: String }],
    
    // ⚙️ Limits & Pricing (For Extra Earning)
    sheetLimit: { type: Number, default: 0 },       // Kitni sheets allowed hain
    imagesPerSheet: { type: Number, default: 0 },   // Ek sheet me kitni photos aayengi
    costPerExtraSheet: { type: Number, default: 0 },// Extra sheet charge
    
    // 🔄 Workflow & Phase State
    totalPhases: { type: Number, default: 3 },      // 1, 2, or 3
    currentPhase: { type: Number, default: 1 },
    status: { type: String, enum: ['Pending', 'Phase1', 'Phase2', 'Reviewing', 'PaymentPending', 'Submitted', 'Split Mode', 'Confirmed', 'Completed'], default: 'Pending' },

    // 👇 SPLIT WORKFLOW LOGIC (NEW) 👇
    finalSubmissionDate: { type: Date }, // First time submit time
    isSplitRequested: { type: Boolean, default: false },
    isFrozen: { type: Boolean, default: false }, // 🔥 NAYA: Manual Lock tracking
    splitCompleted: { type: Boolean, default: false },
    extraCharges: { type: Number, default: 0 },
    splitDetails: {
        hasSplit: { type: Boolean, default: false },
        album1Count: { type: Number, default: 0 },
        album2Count: { type: Number, default: 0 }
    },
    // 👆 END SPLIT WORKFLOW LOGIC 👆

    // 📸 Data Arrays (Stateful Image Tracking)
    images: [{
        url: String,
        previewUrl: { type: String, default: '' },
        status: { type: String, enum: ['active', 'selected', 'rejected'], default: 'active' },
        selectedBy: [{ type: String }], // Array of mobile numbers (Jo family member select karega uska number)
        subFolder: { type: String, default: 'Main Event' }, // ✅ Added subFolder support for Multi-Folder Uploads
        deletedAt: { type: Date, default: null }, // 7-Day Soft Delete / Recovery ke liye
        albumTag: { type: String, default: 'Album 1' } // ✅ For Split Mode categorization
    }],

    // 🔥 NAYA: Family Members proper schema (Replaced sharedWith)
    familyMembers: [{
        mobile: String,
        nickname: String,
        hasSubmitted: { type: Boolean, default: false }
    }], 
    
    // 💰 Payment & Output (PDF)
    extraAmountToPay: { type: Number, default: 0 },
    isPaid: { type: Boolean, default: true }, // False if limits exceeded
    pdfUrl: { type: String, default: '' },    // Final Generated PDF Link
    
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now },
    completedAt: Date
});

// --- 13. USER SUBSCRIPTION SCHEMA (For Extra Family Access) ---
const userSubscriptionSchema = new mongoose.Schema({
    planName: { type: String, required: true }, // e.g. "Family Plus"
    maxFamilyMembers: { type: Number, required: true }, // e.g. 10
    price: { type: Number, required: true },
    validityDays: { type: Number, default: 30 },
    isActive: { type: Boolean, default: true },
    createdAt: { type: Date, default: Date.now }
});

// --- 14. FACE DESCRIPTOR SCHEMA (For Face Recognition Caching) ---
const faceDescriptorSchema = new mongoose.Schema({
    imageUrl: { type: String, required: true, unique: true }, // URL of the photo
    faceDescriptor: { type: [Number], required: true }, // 128-dimensional face descriptor
    folderName: { type: String, default: '' }, // Associated folder name
    subFolderName: { type: String, default: '' }, // Associated subfolder name
    clientMobile: { type: String, default: '' }, // Associated user mobile
    createdAt: { type: Date, default: Date.now },
    lastMatchedAt: { type: Date, default: null } // Track when this was last matched
});

// --- 15. QR SESSION SCHEMA (For Pre-Upload Event Photography) ---
const qrSessionSchema = new mongoose.Schema({
    sessionId: { type: String, required: true, unique: true }, // Unique token for QR link
    studioId: { type: String, required: true }, // Studio/Admin mobile who created it
    studioName: { type: String, default: '' }, // Studio name for display
    title: { type: String, required: true }, // Event title (e.g., "Wedding Reception")
    expiresAt: { type: Date, required: true }, // Session expiry date/time
    maxDownloads: { type: Number, default: 10 }, // Max downloads per user
    isActive: { type: Boolean, default: true }, // Session active status
    // 📍 Live Event location/timing/visibility (all optional)
    venueName: { type: String, default: '' },
    latitude: { type: Number, default: null },
    longitude: { type: Number, default: null },
    startTime: { type: Date, default: null },
    endTime: { type: Date, default: null },
    isPublic: { type: Boolean, default: false },
    registeredUsers: [{
        userId: String, // User's _id
        mobile: String, // User's mobile
        email: String, // User's email
        name: String, // User's name
        faceAngles: {
            center: String, // Base64 center face
            left: String, // Base64 left face
            right: String // Base64 right face
        },
        registeredAt: { type: Date, default: Date.now },
        // 📸 Event Photos notification tracking (Step 1: QR & AI Face workflow)
        hasViewed: { type: Boolean, default: false },
        lastNotifiedAt: { type: Date, default: null },
        reminderCount: { type: Number, default: 0 }
    }],
    rekognitionCollectionId: { type: String, default: '' }, // AWS Rekognition collection for fast face search
    uploadedPhotos: [{
        url: String, // Photo URL
        photoKey: { type: String, default: '' }, // ExternalImageId-safe key (e.g. p_<ts>_<i>)
        indexed: { type: Boolean, default: false }, // true once faces are indexed in the Rekognition collection
        uploadedAt: { type: Date, default: Date.now }
    }],
    createdAt: { type: Date, default: Date.now }
});

const pushSubscriptionSchema = new mongoose.Schema({
    mobile: { type: String, required: true, unique: true, index: true },
    subscription: { type: Object, required: true },
    updatedAt: { type: Date, default: Date.now }
});

module.exports = {
    User: mongoose.model('User', userSchema),
    Studio: mongoose.model('Studio', studioSchema),
    Admin: mongoose.model('Admin', adminSchema),
    Content: mongoose.model('Content', contentSchema),
    Offer: mongoose.model('Offer', offerSchema),
    Booking: mongoose.model('Booking', bookingSchema),
    CollabRequest: mongoose.model('CollabRequest', collabRequestSchema),
    PlatformSetting: mongoose.model('PlatformSetting', platformSettingSchema),
    Service: mongoose.model('Service', serviceSchema),
    Vacancy: mongoose.model('Vacancy', vacancySchema),
    SubscriptionPlan: mongoose.model('SubscriptionPlan', subscriptionPlanSchema),
    AlbumSelection: mongoose.model('AlbumSelection', albumSelectionSchema),
    UserSubscription: mongoose.model('UserSubscription', userSubscriptionSchema),
    FaceDescriptor: mongoose.model('FaceDescriptor', faceDescriptorSchema),
    QrSession: mongoose.model('QrSession', qrSessionSchema),
    PushSubscription: mongoose.model('PushSubscription', pushSubscriptionSchema)
};