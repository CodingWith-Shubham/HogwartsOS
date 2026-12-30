import { Router } from "express";
import { cancelInvoice, createInvoice, getBillableSales, getFinanceOverview } from "../controllers/finance.controllers.js";
import { requireRole, verifyJWT } from "../middlewares/auth.middlewares.js";

const router = Router();

// Apply auth middleware to all routes in this file
router.use(verifyJWT, requireRole("manager", "admin", "super_admin"));

router.route("/overview").get(getFinanceOverview);
router.route("/billable").get(getBillableSales);
router.route("/invoices").post(createInvoice);
router.route("/invoices/:id/cancel").post(cancelInvoice);

export default router;
