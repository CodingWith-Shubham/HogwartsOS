import 'dotenv/config';
import app from "./app.js";
import connectDB from "./db/dbConnection.js";
import { startAttendanceCron } from "./jobs/attendance.cron.js";
import { startWhatsappReminders } from "./services/whatsappReminders.service.js";

const PORT = process.env.PORT || 8000;

async function startServer() {
  await connectDB();
  startAttendanceCron();
  startWhatsappReminders();
  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server is running on port http://localhost:${PORT}`);
  });
  // Node stops a request after 5 minutes, too short for a 200 MB video on a slow connection.
  server.requestTimeout = 30 * 60 * 1000;
}
startServer();
