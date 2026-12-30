import { Router } from "express";
import { 
    getAllExpenses, 
    createExpense, 
    updateExpense, 
    deleteExpense 
} from "../controllers/expense.controllers.js";
import { requireRole, verifyJWT } from "../middlewares/auth.middlewares.js";

const router = Router();

// Apply auth middleware to all routes in this file
router.use(verifyJWT, requireRole("manager", "admin", "super_admin"));

router.route("/")
    .get(getAllExpenses)
    .post(createExpense);

router.route("/:id")
    .put(updateExpense)
    .delete(deleteExpense);

export default router;
