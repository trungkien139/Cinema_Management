const dotenv = require("dotenv");
const path = require("path");

dotenv.config({ path: path.resolve(__dirname, "../../.env") });
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

module.exports = {
  port: Number(process.env.PORT || 4004),
  databaseUrl:
    process.env.DATABASE_URL ||
    "postgresql://postgres:postgres@127.0.0.1:55432/cinema_management",
  vnPayTmnCode: process.env.VNPAY_TMN_CODE || "",
  vnPayHashSecret: process.env.VNPAY_HASH_SECRET || "",
  vnPayEnvironment: process.env.VNPAY_ENVIRONMENT || 'sandbox',
  vnPayPublicCallbacksVerified: process.env.VNPAY_PUBLIC_CALLBACKS_VERIFIED === 'true',
  vnPayPaymentUrl:
    process.env.VNPAY_PAYMENT_URL ||
    (process.env.VNPAY_ENVIRONMENT === 'production' ? '' : "https://sandbox.vnpayment.vn/paymentv2/vpcpay.html"),
  vnPayRefundUrl:
    process.env.VNPAY_REFUND_URL ||
    (process.env.VNPAY_ENVIRONMENT === 'production' ? '' : "https://sandbox.vnpayment.vn/merchant_webapi/api/transaction"),
  vnPayReturnUrl:
    process.env.VNPAY_RETURN_URL ||
    "http://localhost:4004/api/payments/vnpay/return",
  vnPayIpnUrl:
    process.env.VNPAY_IPN_URL ||
    "http://localhost:4004/api/payments/vnpay/ipn",
  frontendUrl: process.env.FRONTEND_URL || "http://localhost:5173",
  paymentProvider: process.env.PAYMENT_PROVIDER || "vnpay",
  allowMockPayments: process.env.ALLOW_MOCK_PAYMENTS === "true",
  bookingServiceBaseUrl:
    process.env.BOOKING_SERVICE_BASE_URL || "http://localhost:4003",
  internalServiceSecret: process.env.INTERNAL_SERVICE_SECRET || "cinema-dev-internal-secret",
};
