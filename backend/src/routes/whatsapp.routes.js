import { Router } from "express";
import {
    actOnReminder, getMessages, linkClient, listConversations, listReminders, markRead, media,
    readSettings, remindClient, reply, takeOver, templates, updateSettings, webhook
} from "../controllers/whatsapp.controllers.js";
import { requireRole, verifyJWT } from "../middlewares/auth.middlewares.js";

const router = Router();

// AiSensy calls this. It proves itself with a signature instead of a sign-in.
router.post("/webhook", webhook);

router.use(verifyJWT, requireRole("sales", "manager", "admin", "super_admin"));
router.get("/conversations", listConversations);
router.get("/conversations/:id/messages", getMessages);
router.post("/conversations/:id/messages", reply);
router.post("/conversations/:id/read", markRead);
router.post("/conversations/:id/take-over", takeOver);
router.post("/conversations/:id/link", linkClient);
router.get("/media/:id", media);
router.get("/templates", templates);
router.get("/reminders", listReminders);
router.post("/reminders", actOnReminder);
router.post("/reminders/client", remindClient);
router.get("/settings", readSettings);
router.put("/settings", requireRole("manager", "admin", "super_admin"), updateSettings);

export default router;
