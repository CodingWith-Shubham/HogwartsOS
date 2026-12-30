import { EditProject, EditingTask } from "../models/editing.models.js";
import { Revision } from "../models/revision.models.js";
import { Correction } from "../models/correction.model.js";
import { ApiResponse } from "../utils/api-response.js";
import { ApiError } from "../utils/api-error.js";
import { Client } from "../models/client.models.js";
import { User } from "../models/user.models.js";
import { Payment } from "../models/payment.models.js";
import { asyncHandler } from "../utils/async-handler.js";
import { sendPushNotification } from "../services/notification.service.js";
import { episodeLabelsBySaleId } from "../utils/episode.js";
import { paidSoFar } from "../utils/extras.js";

const getEditingData = asyncHandler(async (req, res) => {
    const taskFilter = {};
    if (req.query.editorEmail) taskFilter.assignedToEmail = req.query.editorEmail;

    let editProjects = await EditProject.find({}).sort({ createdAt: -1 });
    let editingTasks = await EditingTask.find(taskFilter).sort({ createdAt: -1 });
    let revisions = await Revision.find({}).sort({ createdAt: -1 });

    // Deduplicate revisions to prevent multiple identical client feedbacks from n8n webhook retries
    const uniqueRevisions = [];
    const seenRevisions = new Set();
    for (const rev of revisions) {
        // Resolve the actual target ID. If it has a specific taskId, use that, otherwise use projectId
        const actualTargetId = (rev.taskId && rev.taskId.startsWith('TASK_')) ? rev.taskId : rev.projectId;
        const revKey = `${actualTargetId}_${rev.feedback}`;
        if (!seenRevisions.has(revKey)) {
            seenRevisions.add(revKey);
            uniqueRevisions.push(rev);
        }
    }
    revisions = uniqueRevisions;

    const user = req.user;
    if (user && (user.role === 'super_admin' || user.role === 'admin' || user.role === 'manager')) {
        // Super admins, admins, and managers see all editing tasks/projects.
    } else if (user && user.role === 'editor') {
        const uemail = user.email?.trim().toLowerCase();
        const uname = user.name?.trim().toLowerCase();
        
        editingTasks = editingTasks.filter(task => {
            const email = (task.assignedToEmail || '').trim().toLowerCase();
            const name = (task.assignedToName || '').trim().toLowerCase();
            const emailMatch = email && uemail && email === uemail;
            const nameMatch = name && uname && name === uname;
            return emailMatch || nameMatch;
        });
        
        editProjects = editProjects.filter(project => {
            const email = (project.editorEmail || '').trim().toLowerCase();
            const name = (project.editorName || '').trim().toLowerCase();
            const emailMatch = email && uemail && email === uemail;
            const nameMatch = name && uname && name === uname;
            return emailMatch || nameMatch;
        });
        
        const allowedProjectIds = new Set([
            ...editProjects.map(p => p.editId),
            ...editingTasks.map(t => t.taskId)
        ]);
        revisions = revisions.filter(rev => allowedProjectIds.has(rev.projectId));
    } else if (user && user.role === 'sales') {
        const uname = user.name?.trim().toLowerCase();
        const uemail = user.email?.trim().toLowerCase();
        const uusername = user.username?.trim().toLowerCase();
        
        const allowedLeads = await Client.find({});
        const myLeadIds = new Set(allowedLeads.filter(lead => {
            const assigned = (lead.assignedTo || '').trim().toLowerCase();
            return assigned === uname || assigned === uemail || assigned === uusername;
        }).map(l => l.leadId));
        
        editingTasks = editingTasks.filter(task => myLeadIds.has(task.leadId));
        editProjects = editProjects.filter(project => myLeadIds.has(project.leadId));
        
        const allowedProjectIds = new Set([
            ...editProjects.map(p => p.editId),
            ...editingTasks.map(t => t.taskId)
        ]);
        revisions = revisions.filter(rev => allowedProjectIds.has(rev.projectId));
    }

    const shootIds = [...new Set([...editProjects.map(p => p.shootId), ...editingTasks.map(t => t.shootId)])].filter(Boolean);
    const { Shoot } = await import("../models/shoot.models.js");
    const shoots = await Shoot.find({ shootId: { $in: shootIds } });
    const episodeLabels = await episodeLabelsBySaleId(shoots.map(s => s.upsellCrossSellId));
    const shootMap = {};
    shoots.forEach(s => {
        shootMap[s.shootId] = {
            episodeLabel: episodeLabels.get(s.upsellCrossSellId) || "",
            upsellCrossSellId: s.upsellCrossSellId || "",
            shootDate: s.shootDate,
            shootStartTime: s.shootStartTime,
            shootEndTime: s.shootEndTime
        };
    });

    const formattedProjects = editProjects.map(p => {
        const obj = p.toObject ? p.toObject() : p;
        obj.id = p._id ? p._id.toString() : obj._id;
        if (obj.shootId && shootMap[obj.shootId]) {
            obj.episodeLabel = shootMap[obj.shootId].episodeLabel;
            obj.upsellCrossSellId = shootMap[obj.shootId].upsellCrossSellId;
            obj.shootDate = shootMap[obj.shootId].shootDate;
            obj.shootStartTime = shootMap[obj.shootId].shootStartTime;
            obj.shootEndTime = shootMap[obj.shootId].shootEndTime;
        }
        return obj;
    });

    // Count pending-segregation revisions per task
    const pendingRevisionCounts = {};
    revisions.forEach(rev => {
        if (rev.segregationType === 'pending' || !rev.segregationType) {
            const key = rev.taskId || rev.projectId;
            if (key) pendingRevisionCounts[key] = (pendingRevisionCounts[key] || 0) + 1;
        }
    });

    const formattedTasks = editingTasks.map(t => {
        const obj = t.toObject ? t.toObject() : t;
        obj.id = t._id ? t._id.toString() : obj._id;
        if (obj.shootId && shootMap[obj.shootId]) {
            obj.episodeLabel = shootMap[obj.shootId].episodeLabel;
            obj.upsellCrossSellId = shootMap[obj.shootId].upsellCrossSellId;
            obj.shootDate = shootMap[obj.shootId].shootDate;
            obj.shootStartTime = shootMap[obj.shootId].shootStartTime;
            obj.shootEndTime = shootMap[obj.shootId].shootEndTime;
        }
        obj.pendingFeedbackCount = pendingRevisionCounts[obj.taskId] || 0;
        return obj;
    });

    return res.status(200).json(new ApiResponse(200, {
        editingProjects: formattedProjects,
        tasks: formattedTasks,
        revisions
    }, "Editing data retrieved successfully"));
});

const updateTask = asyncHandler(async (req, res) => {
    const { taskId } = req.params;
    const updateData = req.body;

    if (updateData.managerComment === undefined) {
        delete updateData.managerComment;
    }

    if (updateData.addonPaymentStatus === 'price_set') updateData.addonPricedAt = new Date().toISOString();

    const before =
        (await EditingTask.findOne({ taskId }).lean()) || (await EditProject.findOne({ editId: taskId }).lean());

    // Same dates the n8n route keeps, so "pending with client" shows since when.
    if (updateData.status === 'Draft Sent' && before?.status !== 'Draft Sent') {
        updateData.draftSentToClientAt = new Date().toISOString();
        updateData.draftResentAt = '';
        updateData.clientResponseReminderLevel = 0;
        updateData.clientApprovalReminderLevel = 0;
    }
    if (updateData.status === 'Client Satisfied' && before?.status !== 'Client Satisfied') {
        updateData.clientSatisfiedAt = new Date().toISOString();
    }

    let task = await EditingTask.findOneAndUpdate(
        { taskId },
        { $set: updateData },
        { new: true }
    );

    if (!task) {
        // Fallback for legacy editing projects
        task = await EditProject.findOneAndUpdate(
            { editId: taskId },
            { $set: updateData },
            { new: true }
        );
    }

    if (!task) {
        throw new ApiError(404, "Editing task or project not found");
    }

    // Notifications for manual updates
    if (updateData.status === 'Draft Ready') {
        const notifyUserIds = [];
        const clientForDraft = await Client.findOne({ leadId: task.leadId });
        if (clientForDraft && clientForDraft.assignedTo) {
            const salesUser = await User.findOne({
                $or: [
                    { name: new RegExp(`^${clientForDraft.assignedTo}$`, 'i') },
                    { email: new RegExp(`^${clientForDraft.assignedTo}$`, 'i') },
                    { username: new RegExp(`^${clientForDraft.assignedTo}$`, 'i') }
                ]
            });
            if (salesUser) notifyUserIds.push(salesUser._id);
        }
        sendPushNotification({ userIds: notifyUserIds, roles: ['admin', 'super_admin'] }, {
            title: 'Draft ready for review',
            message: `${task.clientName} is ready for manager review.`,
            href: '/manager'
        }).catch(console.error);
    }
    if (updateData.status === 'Revision Requested') {
        if (task.assignedToEmail || task.editorEmail) {
            const email = task.assignedToEmail || task.editorEmail;
            const editorUser = await User.findOne({ email });
            if (editorUser) {
                sendPushNotification({ userIds: [editorUser._id] }, {
                    title: 'Revision requested',
                    message: `${task.clientName} needs your changes.`,
                    href: '/editor'
                }).catch(console.error);
            }
        }
    }
    if (updateData.status === 'Extra Revision Approved' || updateData.status === 'In Revision') {
        if (task.assignedToEmail || task.editorEmail) {
            const email = task.assignedToEmail || task.editorEmail;
            const editorUser = await User.findOne({ email });
            if (editorUser) {
                sendPushNotification({ userIds: [editorUser._id] }, {
                    title: updateData.status === 'Extra Revision Approved' ? 'Extra revision approved' : 'Revision approved',
                    message: updateData.status === 'Extra Revision Approved' 
                        ? `An extra revision for ${task.clientName} has been approved.`
                        : `A revision for ${task.clientName} has been approved.`,
                    href: '/editor'
                }).catch(console.error);
            }
        }
    }
    const newAssignedToEmail = updateData.assignedToEmail || updateData.editorEmail;
    const oldAssignedToEmail = before?.assignedToEmail || before?.editorEmail;
    if (newAssignedToEmail && newAssignedToEmail !== oldAssignedToEmail) {
        const editorUser = await User.findOne({ email: newAssignedToEmail });
        if (editorUser) {
            sendPushNotification({ userIds: [editorUser._id] }, {
                title: 'New editing task assigned',
                message: `You have been reassigned to edit ${task.clientName}.`,
                href: '/editor'
            }).catch(console.error);
        }
    }

    // If a task is marked as Completed, check if all sibling tasks are Completed
    if (updateData.status === 'Completed' && task.editId && task.taskId) {
        const siblingTasks = await EditingTask.find({ editId: task.editId });
        const allCompleted = siblingTasks.every(t => t.status === 'Completed');
        if (allCompleted) {
            await EditProject.findOneAndUpdate(
                { editId: task.editId },
                { $set: { status: 'Completed' } }
            );
        }
        // Notify Completed
        const notifyUserIds = [];
        if (task.assignedToEmail || task.editorEmail) {
            const email = task.assignedToEmail || task.editorEmail;
            const editorUser = await User.findOne({ email });
            if (editorUser) notifyUserIds.push(editorUser._id);
        }
        const clientForCompleted = await Client.findOne({ leadId: task.leadId });
        if (clientForCompleted && clientForCompleted.assignedTo) {
            const salesUser = await User.findOne({
                $or: [
                    { name: new RegExp(`^${clientForCompleted.assignedTo}$`, 'i') },
                    { email: new RegExp(`^${clientForCompleted.assignedTo}$`, 'i') },
                    { username: new RegExp(`^${clientForCompleted.assignedTo}$`, 'i') }
                ]
            });
            if (salesUser) notifyUserIds.push(salesUser._id);
        }
        sendPushNotification({ userIds: notifyUserIds, roles: ['admin', 'super_admin'] }, {
            title: 'Task Completed',
            message: `The editing task for ${task.clientName} has been completed.`,
            href: '/manager'
        }).catch(console.error);
    }

    // Auto-create Payment log if verified
    if (updateData.addonPaymentStatus === 'verified' && task.extraRevisionCost && task.extraRevisionCost !== "0") {
        const { Payment } = await import("../models/payment.models.js");
        const { Shoot } = await import("../models/shoot.models.js");
        
        // Saving a verified task again must not record the money twice.
        if (before?.addonPaymentStatus !== 'verified') {
            let upsellCrossSellId = "";
            if (task.shootId) {
                const shoot = await Shoot.findOne({ shootId: task.shootId });
                if (shoot && shoot.upsellCrossSellId) {
                    upsellCrossSellId = shoot.upsellCrossSellId;
                }
            }

            const costNum = Number(task.extraRevisionCost);
            await Payment.create({
                paymentId: `PAY_${Date.now()}_REV_ADDON`,
                amount: costNum,
                leadId: task.leadId,
                clientName: task.clientName,
                paymentMode: "Bank Transfer",
                paymentStatus: "Payment Verified",
                installmentLabel: "Revision Addon",
                verifiedBy: updateData.addonVerifiedBy || req.user?.name || "Sales",
                verifiedAt: updateData.addonVerifiedAt || new Date().toISOString(),
                screenshotUrl: task.addonScreenshot || "",
                utrNumber: task.addonUtr || "",
                ...(upsellCrossSellId ? { upsellCrossSellId } : {})
            });
        }
    }

    return res.status(200).json(new ApiResponse(200, { task }, "Task updated successfully"));
});

const addRevision = asyncHandler(async (req, res) => {
    const body = req.body;
    if (!body.projectId || !body.feedback) {
        throw new ApiError(400, "Project ID and feedback are required");
    }

    const revision = await Revision.create({
        projectId: body.projectId,
        clientName: body.clientName || "",
        editorName: body.editorName || "",
        revisionRound: Number(body.revisionRound || 1),
        feedback: body.feedback,
        feedbackGivenBy: req.user?.name || body.feedbackGivenBy || "Client",
        feedbackDate: new Date().toISOString(),
        updatedDraftLink: body.updatedDraftLink || "",
        status: "Pending",
        timestamp: new Date().toISOString()
    });

    return res.status(201).json(new ApiResponse(201, { revision }, "Revision added successfully"));
});

const assignTasks = asyncHandler(async (req, res) => {
    const { shoot_id, lead_id, client_name, email_id, client_email, data_link, service_type, tasks } = req.body;
    
    if (!shoot_id || !data_link || !Array.isArray(tasks) || tasks.length === 0) {
        throw new ApiError(400, "Shoot ID, data link, and at least one task are required");
    }

    // Persist the manager-provided footage link on the shoot record when it isn't set yet
    // (editing-only projects are assigned without any prior footage upload).
    const { Shoot } = await import("../models/shoot.models.js");
    await Shoot.findOneAndUpdate(
        { shootId: shoot_id, dataLink: { $in: ["", null] } },
        { $set: { dataLink: data_link } }
    );

    const createdTasks = [];
    const typeCounters = {};
    const editorTaskCounts = new Map();

    for (const task of tasks) {
        let label = task.task_label || "";
        if (label.endsWith('#1')) {
            if (typeCounters[task.task_type] === undefined) {
                typeCounters[task.task_type] = await EditingTask.countDocuments({ shootId: shoot_id, taskType: task.task_type });
            }
            if (typeCounters[task.task_type] > 0) {
                label = label.replace(/#1$/, `#${typeCounters[task.task_type] + 1}`);
            }
            typeCounters[task.task_type]++;
        }

        const newTask = await EditingTask.create({
            taskId: task.task_id || `TSK_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
            editId: task.edit_id || `EDIT_${shoot_id}_${Math.floor(Math.random() * 1000)}`,
            shootId: shoot_id,
            leadId: lead_id || "",
            clientName: client_name || task.client_name || "",
            emailId: email_id || client_email || "",
            serviceType: service_type || task.service_type || "",
            taskType: task.task_type || "",
            taskLabel: label,
            dataLink: data_link,
            assignedToName: task.editor_name || task.assigned_to_name || "",
            assignedToEmail: task.editor_email || task.assigned_to_email || "",
            status: task.status || "Assigned",
            assignedAt: new Date().toISOString()
        });
        createdTasks.push(newTask);
        
        if (newTask.assignedToEmail) {
            if (!editorTaskCounts.has(newTask.assignedToEmail)) {
                editorTaskCounts.set(newTask.assignedToEmail, 0);
            }
            editorTaskCounts.set(newTask.assignedToEmail, editorTaskCounts.get(newTask.assignedToEmail) + 1);
        }
    }

    // Grouped Notifications for Assignment
    for (const [email, count] of editorTaskCounts.entries()) {
        const editorUser = await User.findOne({ email });
        if (editorUser) {
            sendPushNotification({ userIds: [editorUser._id] }, {
                title: 'New editing tasks assigned',
                message: `You have been assigned ${count} task(s) for ${client_name || 'a client'}.`,
                href: '/editor'
            }).catch(console.error);
        }
    }

    return res.status(201).json(new ApiResponse(201, { tasks: createdTasks }, "Tasks assigned successfully"));
});



// --- N8N Dedicated Endpoints ---

const createProject = asyncHandler(async (req, res) => {
    const body = req.body;
    if (!body.editId || !body.leadId) {
        throw new ApiError(400, "Edit ID and Lead ID are required");
    }
    const project = await EditProject.create(body);
    return res.status(201).json(new ApiResponse(201, { project }, "Project created"));
});

const getProjects = asyncHandler(async (req, res) => {
    const filter = {};
    if (req.query.final_delivered) filter.finalDelivered = req.query.final_delivered === 'true';
    if (req.query.deadline_notified) filter.deadlineNotified = req.query.deadline_notified === 'true';
    
    const projects = await EditProject.find(filter).sort({ createdAt: -1 });
    return res.status(200).json(new ApiResponse(200, { projects }, "Projects fetched"));
});

const getProjectById = asyncHandler(async (req, res) => {
    const { edit_id } = req.params;
    let project = await EditProject.findOne({ editId: edit_id });
    if (!project) {
        project = await EditingTask.findOne({ taskId: edit_id });
    }
    if (!project) throw new ApiError(404, "Project or Task not found");
    
    // Attach snake_case aliases for N8N compatibility
    const projectData = project.toObject();
    projectData.revision_count = projectData.revisionCount;
    projectData.max_free_revisions = projectData.maxFreeRevisions;
    projectData.current_draft_link = projectData.draftLink || projectData.currentDraftLink;
    
    return res.status(200).json(new ApiResponse(200, { project: projectData }, "Project fetched"));
});

const updateProject = asyncHandler(async (req, res) => {
    const { edit_id } = req.params;
    const updates = { ...req.body };
    
    // Map N8N snake_case fields to Mongoose camelCase
    if (updates.revision_count !== undefined) updates.revisionCount = Number(updates.revision_count);
    if (updates.current_draft_link !== undefined) {
        updates.draftLink = updates.current_draft_link;
        updates.currentDraftLink = updates.current_draft_link;
    }
    if (updates.deadline_notified !== undefined) updates.deadlineNotified = updates.deadline_notified === 'true' || updates.deadline_notified === true;
    if (updates.final_delivered !== undefined) updates.finalDelivered = updates.final_delivered === 'true' || updates.final_delivered === true;
    if (updates.extra_revision_approved !== undefined) updates.extraRevisionApproved = updates.extra_revision_approved === 'true' || updates.extra_revision_approved === true;
    if (updates.extra_revision_cost !== undefined) updates.extraRevisionCost = updates.extra_revision_cost;
    if (updates.handover_to_client !== undefined) updates.handoverToClient = updates.handover_to_client;

    // TAT Reminder: Auto-set timestamps on status transitions
    if (updates.status === 'Draft Sent' && !updates.draftSentToClientAt) {
        updates.draftSentToClientAt = new Date().toISOString();
        updates.clientResponseReminderLevel = 0; // Reset reminders for new draft
        updates.clientApprovalReminderLevel = 0;
    }
    if (updates.status === 'Client Satisfied') {
        updates.clientSatisfiedAt = new Date().toISOString();
    }
    if (updates.status === 'In Progress' && updates.revisionCount !== undefined) {
        // Client requested revision — mark the review timestamp
        updates.clientReviewedAt = new Date().toISOString();
    }

    // Fetch the project first to check maxFreeRevisions
    let projectToUpdate = await EditProject.findOne({ editId: edit_id });
    if (!projectToUpdate) {
        projectToUpdate = await EditingTask.findOne({ taskId: edit_id });
    }
    if (!projectToUpdate) throw new ApiError(404, "Project or Task not found");

    // Automatically enforce Extra Revision flow if exceeding free revisions
    if (updates.revisionCount !== undefined && updates.revisionCount > (projectToUpdate.maxFreeRevisions || 2)) {
        if (updates.revisionCount > (projectToUpdate.revisionCount || 0)) {
            updates.status = 'Pending Extra Revision Approval';
            updates.extraRevisionApproved = false; // Reset approval ONLY if a new revision was actually added
        }
    }

    if (updates.managerComment === undefined) {
        delete updates.managerComment;
    }

    let project = await EditProject.findOneAndUpdate(
        { editId: edit_id },
        { $set: updates },
        { new: true }
    );
    if (!project) {
        project = await EditingTask.findOneAndUpdate(
            { taskId: edit_id },
            { $set: updates },
            { new: true }
        );
    }
    if (!project) throw new ApiError(404, "Project or Task not found");

    // Notifications
    if (updates.status === 'Draft Ready') {
        const notifyUserIds = [];
        const clientForDraft = await Client.findOne({ leadId: projectToUpdate.leadId });
        if (clientForDraft && clientForDraft.assignedTo) {
            const salesUser = await User.findOne({
                $or: [
                    { name: new RegExp(`^${clientForDraft.assignedTo}$`, 'i') },
                    { email: new RegExp(`^${clientForDraft.assignedTo}$`, 'i') },
                    { username: new RegExp(`^${clientForDraft.assignedTo}$`, 'i') }
                ]
            });
            if (salesUser) notifyUserIds.push(salesUser._id);
        }
        sendPushNotification({ userIds: notifyUserIds, roles: ['admin', 'super_admin'] }, {
            title: 'Draft ready for review',
            message: `${project.clientName} is ready for manager review.`,
            href: '/manager'
        }).catch(console.error);
    }
    if (updates.status === 'Pending Extra Revision Approval') {
        const notifyUserIds = [];
        const clientForDraft = await Client.findOne({ leadId: projectToUpdate.leadId });
        if (clientForDraft && clientForDraft.assignedTo) {
            const salesUser = await User.findOne({
                $or: [
                    { name: new RegExp(`^${clientForDraft.assignedTo}$`, 'i') },
                    { email: new RegExp(`^${clientForDraft.assignedTo}$`, 'i') },
                    { username: new RegExp(`^${clientForDraft.assignedTo}$`, 'i') }
                ]
            });
            if (salesUser) notifyUserIds.push(salesUser._id);
        }
        sendPushNotification({ userIds: notifyUserIds, roles: ['admin', 'super_admin'] }, {
            title: 'Pending Extra Revision Approval',
            message: `${project.clientName} requires approval for an extra revision.`,
            href: '/manager'
        }).catch(console.error);
    }
    if (updates.status === 'Revision Requested') {
        if (project.assignedToEmail) {
            const editorUser = await User.findOne({ email: project.assignedToEmail });
            if (editorUser) {
                sendPushNotification({ userIds: [editorUser._id] }, {
                    title: 'Revision requested',
                    message: `${project.clientName} needs your changes.`,
                    href: '/editor'
                }).catch(console.error);
            }
        }
    }

    if (updates.addonScreenshot && (!projectToUpdate || projectToUpdate.addonScreenshot !== updates.addonScreenshot)) {
        const notifyUserIds = [];
        const clientForAddon = await Client.findOne({ leadId: project.leadId });
        if (clientForAddon && clientForAddon.assignedTo) {
            const salesUser = await User.findOne({
                $or: [
                    { name: new RegExp(`^${clientForAddon.assignedTo}$`, 'i') },
                    { email: new RegExp(`^${clientForAddon.assignedTo}$`, 'i') },
                    { username: new RegExp(`^${clientForAddon.assignedTo}$`, 'i') }
                ]
            });
            if (salesUser) notifyUserIds.push(salesUser._id);
        }
        sendPushNotification({ userIds: notifyUserIds, roles: ['admin', 'super_admin'] }, {
            title: 'Revision Addon Payment needs verification',
            message: `A revision addon payment screenshot for ${project.clientName} has been uploaded.`,
            href: '/manager'
        }).catch(console.error);
    }

    // Automatically log Addon payment as a MongoDB Payment document
    const isVerifyingAddon = updates.addonPaymentStatus && updates.addonPaymentStatus.toLowerCase() === "verified";
    const wasAlreadyVerified = projectToUpdate && projectToUpdate.addonPaymentStatus && projectToUpdate.addonPaymentStatus.toLowerCase() === "verified";
    
    if (isVerifyingAddon && !wasAlreadyVerified) {
        const { Shoot } = await import("../models/shoot.models.js");
        const paymentAmount = Number(project.extraRevisionCost || 0);
        
        let upsellCrossSellId = "";
        if (project.shootId) {
            const shoot = await Shoot.findOne({ shootId: project.shootId });
            if (shoot && shoot.upsellCrossSellId) {
                upsellCrossSellId = shoot.upsellCrossSellId;
            }
        }

        const previousAmount = await paidSoFar(project.leadId, upsellCrossSellId);
        if (paymentAmount > 0) await Payment.create({
            paymentId: `PAY_${Date.now()}_REV_ADDON`,
            leadId: project.leadId,
            clientName: project.clientName,
            amount: paymentAmount,
            paymentLinkSent: false,
            paymentStatus: "Payment Verified",
            verifiedBy: updates.verified_by || "System",
            verifiedAt: updates.verified_at || new Date().toISOString(),
            totalCost: paymentAmount,
            remainingAmount: 0,
            paymentCompleted: true,
            installmentNumber: "Revision Addon",
            installmentLabel: "Revision Addon",
            paymentMode: "Online",
            screenshotUrl: project.addonScreenshot || "",
            utrNumber: "Not provided",
            amountPaidSoFar: previousAmount + paymentAmount,
            ...(upsellCrossSellId ? { upsellCrossSellId } : {})
        });
    }

    return res.status(200).json(new ApiResponse(200, { project }, "Project updated"));
});

const createTask = asyncHandler(async (req, res) => {
    const rawBody = req.body;
    
    // Map snake_case from N8N to camelCase for Mongoose
    const body = {
        taskId: rawBody.taskId || rawBody.task_id,
        editId: rawBody.editId || rawBody.edit_id,
        shootId: rawBody.shootId || rawBody.shoot_id || "",
        leadId: rawBody.leadId || rawBody.lead_id || "UNKNOWN_LEAD",
        clientName: rawBody.clientName || rawBody.client_name || "",
        emailId: rawBody.emailId || rawBody.clientEmail || rawBody.client_email || rawBody.email_id || "",
        serviceType: rawBody.serviceType || rawBody.service_type || "",
        taskType: rawBody.taskType || rawBody.task_type || "",
        taskLabel: rawBody.taskLabel || rawBody.task_label || "",
        dataLink: rawBody.dataLink || rawBody.data_link || "",
        assignedToName: rawBody.assignedToName || rawBody.assigned_to_name || "",
        assignedToEmail: rawBody.assignedToEmail || rawBody.assigned_to_email || "",
        status: rawBody.status || "Assigned",
        managerComment: rawBody.managerComment || rawBody.manager_comment || "",
        deadlineAt: rawBody.deadlineAt || rawBody.deadline_at || "",
        assignedAt: rawBody.assignedAt || rawBody.assigned_at || new Date().toISOString()
    };

    if (!body.taskId || !body.editId) {
        throw new ApiError(400, "Task ID and Edit ID are required");
    }

    // Auto-create EditProject if it doesn't exist (using upsert to prevent race conditions during bulk N8N inserts)
    await EditProject.findOneAndUpdate(
        { editId: body.editId },
        {
            $setOnInsert: {
                shootId: body.shootId,
                leadId: body.leadId,
                clientName: body.clientName,
                emailId: body.emailId,
                serviceType: body.serviceType,
                dataLink: body.dataLink,
                status: "Editing",
                editStartDate: new Date().toISOString().split('T')[0],
                assignedAt: body.assignedAt,
                deadlineAt: body.deadlineAt,
                editorName: body.assignedToName,
                editorEmail: body.assignedToEmail,
            }
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    // Fix N8N overriding labels with #1 by appending the correct index
    if (body.taskLabel && body.taskLabel.endsWith('#1')) {
        const existingCount = await EditingTask.countDocuments({ 
            shootId: body.shootId, 
            taskType: body.taskType 
        });
        if (existingCount > 0) {
            body.taskLabel = body.taskLabel.replace(/#1$/, `#${existingCount + 1}`);
        }
    }

    const task = await EditingTask.create(body);
    return res.status(201).json(new ApiResponse(201, { task }, "Task created"));
});

const getTaskById = asyncHandler(async (req, res) => {
    const { task_id } = req.params;
    const task = await EditingTask.findOne({ taskId: task_id });
    if (!task) throw new ApiError(404, "Task not found");
    const taskData = task.toObject();
    taskData.revision_count = taskData.revisionCount;
    taskData.max_free_revisions = taskData.maxFreeRevisions;
    taskData.current_draft_link = taskData.draftLink;

    return res.status(200).json(new ApiResponse(200, { task: taskData }, "Task fetched"));
});

const updateTaskById = asyncHandler(async (req, res) => {
    const { task_id } = req.params;
    const updates = { ...req.body };
    
    // Map N8N snake_case fields to Mongoose camelCase
    if (updates.assigned_to_name !== undefined) updates.assignedToName = updates.assigned_to_name;
    if (updates.assigned_to_email !== undefined) updates.assignedToEmail = updates.assigned_to_email;
    if (updates.previous_editor_name !== undefined) updates.previousEditorName = updates.previous_editor_name;
    if (updates.previous_editor_email !== undefined) updates.previousEditorEmail = updates.previous_editor_email;
    if (updates.reallocation_reason !== undefined) updates.reallocationReason = updates.reallocation_reason;
    if (updates.allocation_history !== undefined) {
        try {
            updates.allocationHistory = typeof updates.allocation_history === 'string' ? JSON.parse(updates.allocation_history) : updates.allocation_history;
        } catch(e) {}
    }
    
    if (updates.revision_count !== undefined) updates.revisionCount = Number(updates.revision_count);
    if (updates.current_draft_link !== undefined) updates.draftLink = updates.current_draft_link;
    if (updates.extra_revision_approved !== undefined) updates.extraRevisionApproved = updates.extra_revision_approved === 'true' || updates.extra_revision_approved === true;
    if (updates.extra_revision_cost !== undefined) updates.extraRevisionCost = updates.extra_revision_cost;

    const task = await EditingTask.findOne({ taskId: task_id });
    if (!task) throw new ApiError(404, "Task not found");

    // Automatically enforce Extra Revision flow if exceeding free revisions
    if (updates.revisionCount !== undefined && updates.revisionCount > (task.maxFreeRevisions || 2)) {
        if (updates.revisionCount > (task.revisionCount || 0)) {
            updates.status = 'Pending Extra Revision Approval';
            updates.extraRevisionApproved = false; // Reset approval ONLY if a new revision was actually added
        }
    }

    if (updates.assignedToEmail && updates.assignedToEmail !== task.assignedToEmail) {
        const historyEntry = {
            previousEditorName: task.assignedToName,
            previousEditorEmail: task.assignedToEmail,
            newEditorName: updates.assignedToName,
            newEditorEmail: updates.assignedToEmail,
            reallocatedAt: new Date().toISOString(),
            reason: updates.reallocationReason || "Reassigned by manager"
        };
        const currentHistory = Array.isArray(task.allocationHistory) ? task.allocationHistory : [];
        updates.allocationHistory = [...currentHistory, historyEntry];
    }

    if (updates.managerComment === undefined) {
        delete updates.managerComment;
    }

    // Notifications for manual updates
    if (updates.status === 'Completed') {
        const notifyUserIds = [];
        if (task.assignedToEmail || task.editorEmail) {
            const email = task.assignedToEmail || task.editorEmail;
            const editorUser = await User.findOne({ email });
            if (editorUser) notifyUserIds.push(editorUser._id);
        }
        const clientForCompleted = await Client.findOne({ leadId: task.leadId });
        if (clientForCompleted && clientForCompleted.assignedTo) {
            const salesUser = await User.findOne({
                $or: [
                    { name: new RegExp(`^${clientForCompleted.assignedTo}$`, 'i') },
                    { email: new RegExp(`^${clientForCompleted.assignedTo}$`, 'i') },
                    { username: new RegExp(`^${clientForCompleted.assignedTo}$`, 'i') }
                ]
            });
            if (salesUser) notifyUserIds.push(salesUser._id);
        }
        sendPushNotification({ userIds: notifyUserIds, roles: ['admin', 'super_admin'] }, {
            title: 'Task Completed',
            message: `The editing task for ${task.clientName} has been completed.`,
            href: '/manager'
        }).catch(console.error);
    }
    if (updates.status === 'Draft Ready') {
        const notifyUserIds = [];
        const clientForDraft = await Client.findOne({ leadId: task.leadId });
        if (clientForDraft && clientForDraft.assignedTo) {
            const salesUser = await User.findOne({
                $or: [
                    { name: new RegExp(`^${clientForDraft.assignedTo}$`, 'i') },
                    { email: new RegExp(`^${clientForDraft.assignedTo}$`, 'i') },
                    { username: new RegExp(`^${clientForDraft.assignedTo}$`, 'i') }
                ]
            });
            if (salesUser) notifyUserIds.push(salesUser._id);
        }
        sendPushNotification({ userIds: notifyUserIds, roles: ['admin', 'super_admin'] }, {
            title: 'Draft ready for review',
            message: `${task.clientName} is ready for manager review.`,
            href: '/manager'
        }).catch(console.error);
    }
    if (updates.status === 'Pending Extra Revision Approval') {
        const notifyUserIds = [];
        const clientForDraft = await Client.findOne({ leadId: task.leadId });
        if (clientForDraft && clientForDraft.assignedTo) {
            const salesUser = await User.findOne({
                $or: [
                    { name: new RegExp(`^${clientForDraft.assignedTo}$`, 'i') },
                    { email: new RegExp(`^${clientForDraft.assignedTo}$`, 'i') },
                    { username: new RegExp(`^${clientForDraft.assignedTo}$`, 'i') }
                ]
            });
            if (salesUser) notifyUserIds.push(salesUser._id);
        }
        sendPushNotification({ userIds: notifyUserIds, roles: ['admin', 'super_admin'] }, {
            title: 'Pending Extra Revision Approval',
            message: `${task.clientName} requires approval for an extra revision.`,
            href: '/manager'
        }).catch(console.error);
    }
    if (updates.status === 'Revision Requested') {
        if (task.assignedToEmail) {
            const editorUser = await User.findOne({ email: task.assignedToEmail });
            if (editorUser) {
                sendPushNotification({ userIds: [editorUser._id] }, {
                    title: 'Revision requested',
                    message: `${task.clientName} needs your changes.`,
                    href: '/editor'
                }).catch(console.error);
            }
        }
    }
    if (updates.assignedToEmail && updates.assignedToEmail !== task.assignedToEmail) {
        const editorUser = await User.findOne({ email: updates.assignedToEmail });
        if (editorUser) {
            sendPushNotification({ userIds: [editorUser._id] }, {
                title: 'New editing task assigned',
                message: `You have been reassigned to edit ${task.clientName}.`,
                href: '/editor'
            }).catch(console.error);
        }
    }
    if (updates.status === 'Extra Revision Approved') {
        if (task.assignedToEmail) {
            const editorUser = await User.findOne({ email: task.assignedToEmail });
            if (editorUser) {
                sendPushNotification({ userIds: [editorUser._id] }, {
                    title: 'Extra revision approved',
                    message: `An extra revision for ${task.clientName} has been approved.`,
                    href: '/editor'
                }).catch(console.error);
            }
        }
    }

    // TAT Reminder: Auto-set timestamps on status transitions
    if (updates.status === 'Draft Sent' && !task.draftSentToClientAt) {
        updates.draftSentToClientAt = new Date().toISOString();
        updates.clientResponseReminderLevel = 0;
        updates.clientApprovalReminderLevel = 0;
    } else if (updates.status === 'Draft Sent' && task.draftSentToClientAt) {
        // Re-sending draft (after corrections) — update timestamp and reset client response reminders
        updates.draftSentToClientAt = new Date().toISOString();
        updates.clientResponseReminderLevel = 0;
    }
    if (updates.status === 'Client Satisfied') {
        updates.clientSatisfiedAt = new Date().toISOString();
    }
    if (updates.status === 'In Progress' && task.status === 'Draft Sent') {
        // Client requested revision — mark the review timestamp
        updates.clientReviewedAt = new Date().toISOString();
    }
    // When editor starts work (status changes from Assigned to In Progress), reset editor start reminders
    if (updates.status === 'In Progress' && task.status === 'Assigned') {
        updates.editorStartReminderLevel = 0;
    }

    const updated = await EditingTask.findOneAndUpdate(
        { taskId: task_id },
        { $set: updates },
        { new: true }
    );

    return res.status(200).json(new ApiResponse(200, { task: updated }, "Task updated"));
});

const createRevision = asyncHandler(async (req, res) => {
    const body = req.body;
    if (!body.projectId) throw new ApiError(400, "Project ID is required");
    
    const revision = await Revision.create({
        ...body,
        timestamp: new Date().toISOString()
    });
    return res.status(201).json(new ApiResponse(201, { revision }, "Revision created"));
});

const getEditorWorkload = asyncHandler(async (req, res) => {
    const editors = await User.find({ role: 'editor' });
    
    const activeProjectStatuses = ['Editing', 'Extra Revision Approved', 'Revision Requested', 'Draft Sent', 'Draft Ready', 'Correction Requested'];
    const activeTaskStatuses = ['Assigned', 'In Progress', 'Editing', 'Extra Revision Approved', 'Revision Requested', 'Draft Sent', 'Draft Ready', 'Correction Requested'];
    
    const activeProjects = await EditProject.find({ status: { $in: activeProjectStatuses } });
    const activeTasks = await EditingTask.find({ status: { $in: activeTaskStatuses } });

    const workloads = editors.map(editor => {
        const editorName = (editor.name || "").trim().toLowerCase();
        
        const myProjects = activeProjects.filter(p => (p.editorName || "").trim().toLowerCase() === editorName);
        const myTasks = activeTasks.filter(t => (t.assignedToName || "").trim().toLowerCase() === editorName);

        const values = {
            podcastDraft: 0,
            podcastEdit: 0,
            reelDraft: 0,
            reelEdit: 0,
            longFormatVideo: 0,
            teaserDemo: 0,
            teaser: 0,
            thumbnail: 0
        };

        const normalizeQuantity = (val) => {
            if (!val) return 0;
            const parsed = parseInt(String(val).replace(/\D/g, ''), 10);
            return isNaN(parsed) ? 0 : parsed;
        };

        myProjects.forEach(p => {
            values.podcastDraft += normalizeQuantity(p.podcastDraft);
            values.podcastEdit += normalizeQuantity(p.podcastEdit);
            values.reelDraft += normalizeQuantity(p.reelDraft);
            values.reelEdit += normalizeQuantity(p.reel || p.reelDraft);
            values.longFormatVideo += normalizeQuantity(p.longFormatVideo);
            values.teaserDemo += normalizeQuantity(p.teaserDemo);
            values.teaser += normalizeQuantity(p.teaser);
            values.thumbnail += normalizeQuantity(p.thumbnail);
        });

        myTasks.forEach(t => {
            const tType = t.taskType || "";
            if (tType === 'podcast_edit') values.podcastEdit += 1;
            else if (tType === 'teaser_edit') values.teaser += 1;
            else if (tType === 'reel_edit' || tType === 'short_format_video') values.reelEdit += 1;
            else if (tType === 'thumbnail_edit') values.thumbnail += 1;
            else if (tType === 'long_format_video') values.longFormatVideo += 1;
        });

        const mappedTaskTypes = ['podcast_edit', 'teaser_edit', 'reel_edit', 'short_format_video', 'thumbnail_edit', 'long_format_video'];
        const unmappedTasksCount = myTasks.filter(t => !mappedTaskTypes.includes(t.taskType)).length;
        
        const totalDeliverables = Object.values(values).reduce((sum, val) => sum + val, 0) + unmappedTasksCount;

        return {
            editorName: editor.name,
            activeProjects: myProjects.length + myTasks.length,
            totalDeliverables,
            podcastDraft: String(values.podcastDraft),
            podcastEdit: String(values.podcastEdit),
            reelDraft: String(values.reelDraft),
            reelEdit: String(values.reelEdit),
            longFormatVideo: String(values.longFormatVideo),
            teaserDemo: String(values.teaserDemo),
            teaser: String(values.teaser),
            thumbnail: String(values.thumbnail)
        };
    });

    return res.status(200).json(new ApiResponse(200, { workloads }, "Editor workload fetched successfully"));
});

// --- TAT Reminder System ---

/**
 * GET /api/v1/editing/reminder-candidates?type=manager_allocation|editor_start|client_response|client_approval
 * Returns tasks/projects that are eligible for reminders based on elapsed time.
 * n8n calls this hourly to find items that need reminder emails.
 */
const getReminderCandidates = asyncHandler(async (req, res) => {
    const { type } = req.query;
    if (!type) throw new ApiError(400, "Query parameter 'type' is required");

    const now = new Date();
    let candidates = [];

    if (type === 'manager_allocation') {
        // R1: Shoots where dataLink is uploaded but no editing tasks have been assigned yet.
        // We look for shoots with driveLinkUploaded=true that have NO corresponding EditingTask.
        const { Shoot } = await import("../models/shoot.models.js");
        const shoots = await Shoot.find({ driveLinkUploaded: true });
        const SPACE_ONLY_SERVICE_REGEX = /only[\s-]*space/i;

        for (const shoot of shoots) {
            // "Only space" (studio rental) bookings never need an editor — the
            // uploaded footage goes straight to the manager's Completed tab, so
            // skip allocation reminders for them entirely.
            let spaceOnly = SPACE_ONLY_SERVICE_REGEX.test(String(shoot.serviceName || "").trim());
            if (!spaceOnly && !String(shoot.serviceName || "").trim()) {
                // Legacy fallback for shoots created before serviceName was stored:
                // resolve the service from the deliverable sets via deliverableSetIndex.
                try {
                    let idx = Number(shoot.deliverableSetIndex ?? 0);
                    if (!Number.isFinite(idx) || idx < 0) idx = 0;
                    if (idx >= 100) idx = idx % 100;
                    let sets = [];
                    if (shoot.upsellCrossSellId) {
                        const { UpsellCrossSell } = await import("../models/upsellCrossSell.models.js");
                        const upsell = await UpsellCrossSell.findById(shoot.upsellCrossSellId).catch(() => null);
                        sets = upsell?.deliverableSets?.length ? upsell.deliverableSets : (upsell?.deliverable_sets || []);
                    } else {
                        const spaceClient = await Client.findOne({ leadId: shoot.leadId });
                        sets = spaceClient?.deliverableSets?.length ? spaceClient.deliverableSets : (spaceClient?.deliverable_sets || []);
                    }
                    spaceOnly = SPACE_ONLY_SERVICE_REGEX.test(String(sets?.[idx]?.serviceName || sets?.[idx]?.service_name || ""));
                } catch { /* non-fatal — treat as a regular shoot */ }
            }
            // Final fallback: space-only bookings are the only shoots stored
            // with a date but no start/end times.
            if (!spaceOnly && shoot.shootDate && !shoot.shootStartTime && !shoot.shootEndTime && shoot.isEditingOnly !== true) {
                spaceOnly = true;
            }
            if (spaceOnly) continue;

            // Check if any editing tasks exist for this shoot
            const taskCount = await EditingTask.countDocuments({ shootId: shoot.shootId });
            if (taskCount > 0) continue; // Editor already allocated

            // Calculate hours since the shoot's dataLink was shared
            const sharedAt = shoot.updatedAt || shoot.createdAt;
            const hoursElapsed = (now - sharedAt) / (1000 * 60 * 60);
            const currentLevel = shoot.managerAllocationReminderLevel || 0;

            // Determine which reminder level should fire
            let targetLevel = 0;
            if (hoursElapsed >= 48) targetLevel = 4;
            else if (hoursElapsed >= 32) targetLevel = 3;
            else if (hoursElapsed >= 28) targetLevel = 2;
            else if (hoursElapsed >= 24) targetLevel = 1;

            if (targetLevel > currentLevel) {
                // Look up client info for the email
                const client = await Client.findOne({ leadId: shoot.leadId });
                candidates.push({
                    shootId: shoot.shootId,
                    leadId: shoot.leadId,
                    clientName: shoot.clientName || client?.name || '',
                    clientEmail: shoot.clientEmailId || client?.clientEmail || '',
                    dataLink: shoot.dataLink || '',
                    assignedTo: shoot.assignedTo || client?.assignedTo || '',
                    hoursElapsed: Math.round(hoursElapsed * 10) / 10,
                    currentLevel,
                    targetLevel
                });
            }
        }
    }

    else if (type === 'editor_start') {
        // R2: Editor assigned but status still "Assigned" (hasn't started working)
        const tasks = await EditingTask.find({ 
            status: 'Assigned',
            finalDelivered: false
        });

        for (const task of tasks) {
            const assignedAt = task.assignedAt ? new Date(task.assignedAt) : task.createdAt;
            const hoursElapsed = (now - assignedAt) / (1000 * 60 * 60);
            const currentLevel = task.editorStartReminderLevel || 0;

            let targetLevel = 0;
            if (hoursElapsed >= 72) targetLevel = 4;
            else if (hoursElapsed >= 60) targetLevel = 3;
            else if (hoursElapsed >= 48) targetLevel = 2;
            else if (hoursElapsed >= 32) targetLevel = 1;

            if (targetLevel > currentLevel) {
                candidates.push({
                    taskId: task.taskId,
                    editId: task.editId,
                    shootId: task.shootId,
                    leadId: task.leadId,
                    clientName: task.clientName,
                    taskLabel: task.taskLabel,
                    serviceType: task.serviceType,
                    assignedToName: task.assignedToName,
                    assignedToEmail: task.assignedToEmail,
                    assignedAt: task.assignedAt,
                    hoursElapsed: Math.round(hoursElapsed * 10) / 10,
                    currentLevel,
                    targetLevel
                });
            }
        }
    }

    else if (type === 'client_response') {
        // R3: Draft sent to client but no response (no "Satisfied" or "Not Satisfied" click)
        // Look for tasks/projects with status "Draft Sent" and draftSentToClientAt set
        const tasks = await EditingTask.find({ 
            status: 'Draft Sent',
            finalDelivered: false,
            draftSentToClientAt: { $ne: '' }
        });

        for (const task of tasks) {
            const sentAt = new Date(task.draftSentToClientAt);
            const hoursElapsed = (now - sentAt) / (1000 * 60 * 60);
            const currentLevel = task.clientResponseReminderLevel || 0;

            let targetLevel = 0;
            if (hoursElapsed >= 72) targetLevel = 3;
            else if (hoursElapsed >= 48) targetLevel = 2;
            else if (hoursElapsed >= 24) targetLevel = 1;

            if (targetLevel > currentLevel) {
                // Look up assigned salesperson from client record
                const client = await Client.findOne({ leadId: task.leadId });
                candidates.push({
                    taskId: task.taskId,
                    editId: task.editId,
                    leadId: task.leadId,
                    clientName: task.clientName,
                    clientEmail: task.emailId || client?.clientEmail || '',
                    taskLabel: task.taskLabel,
                    serviceType: task.serviceType,
                    assignedToName: task.assignedToName,
                    assignedSalesperson: client?.assignedTo || '',
                    draftSentToClientAt: task.draftSentToClientAt,
                    hoursElapsed: Math.round(hoursElapsed * 10) / 10,
                    currentLevel,
                    targetLevel
                });
            }
        }

        // Also check EditProject (legacy)
        const projects = await EditProject.find({
            status: 'Draft Sent',
            finalDelivered: false,
            draftSentToClientAt: { $ne: '' }
        });

        for (const project of projects) {
            const sentAt = new Date(project.draftSentToClientAt);
            const hoursElapsed = (now - sentAt) / (1000 * 60 * 60);
            const currentLevel = project.clientResponseReminderLevel || 0;

            let targetLevel = 0;
            if (hoursElapsed >= 72) targetLevel = 3;
            else if (hoursElapsed >= 48) targetLevel = 2;
            else if (hoursElapsed >= 24) targetLevel = 1;

            if (targetLevel > currentLevel) {
                const client = await Client.findOne({ leadId: project.leadId });
                candidates.push({
                    editId: project.editId,
                    leadId: project.leadId,
                    clientName: project.clientName,
                    clientEmail: project.emailId || client?.clientEmail || '',
                    serviceType: project.serviceType,
                    editorName: project.editorName,
                    assignedSalesperson: client?.assignedTo || '',
                    draftSentToClientAt: project.draftSentToClientAt,
                    hoursElapsed: Math.round(hoursElapsed * 10) / 10,
                    currentLevel,
                    targetLevel,
                    isProject: true
                });
            }
        }
    }

    else if (type === 'client_approval') {
        // R4: Client has reviewed (clicked Not Satisfied, corrections were made and sent back)
        // but client hasn't confirmed final OK yet.
        // Look for tasks with status "Draft Sent" and clientReviewedAt set (meaning this is a re-sent draft after corrections)
        const tasks = await EditingTask.find({
            status: 'Draft Sent',
            finalDelivered: false,
            clientReviewedAt: { $ne: '' },
            clientSatisfiedAt: ''
        });

        for (const task of tasks) {
            const reviewedAt = new Date(task.clientReviewedAt);
            const hoursElapsed = (now - reviewedAt) / (1000 * 60 * 60);
            const currentLevel = task.clientApprovalReminderLevel || 0;

            let targetLevel = 0;
            if (hoursElapsed >= 48) targetLevel = 2;
            else if (hoursElapsed >= 24) targetLevel = 1;

            if (targetLevel > currentLevel) {
                const client = await Client.findOne({ leadId: task.leadId });
                candidates.push({
                    taskId: task.taskId,
                    editId: task.editId,
                    leadId: task.leadId,
                    clientName: task.clientName,
                    clientEmail: task.emailId || client?.clientEmail || '',
                    taskLabel: task.taskLabel,
                    serviceType: task.serviceType,
                    assignedSalesperson: client?.assignedTo || '',
                    clientReviewedAt: task.clientReviewedAt,
                    hoursElapsed: Math.round(hoursElapsed * 10) / 10,
                    currentLevel,
                    targetLevel
                });
            }
        }
    }

    else {
        throw new ApiError(400, "Invalid reminder type. Use: manager_allocation, editor_start, client_response, client_approval");
    }

    return res.status(200).json(new ApiResponse(200, { candidates, type }, `Reminder candidates fetched for type: ${type}`));
});

/**
 * PUT /api/v1/editing/reminder-level
 * Updates the reminder level for a task/project after n8n sends the reminder email.
 * Body: { id, field, level, idType: "taskId"|"editId"|"shootId" }
 */
const updateReminderLevel = asyncHandler(async (req, res) => {
    const { id, field, level, idType } = req.body;
    
    if (!id || !field || level === undefined) {
        throw new ApiError(400, "id, field, and level are required");
    }

    const validFields = [
        'managerAllocationReminderLevel',
        'editorStartReminderLevel', 
        'clientResponseReminderLevel',
        'clientApprovalReminderLevel'
    ];
    if (!validFields.includes(field)) {
        throw new ApiError(400, `Invalid field. Use: ${validFields.join(', ')}`);
    }

    let updated = null;

    if (idType === 'shootId') {
        // R1: Update the Shoot document directly (EditProject may not exist yet)
        const { Shoot } = await import("../models/shoot.models.js");
        updated = await Shoot.findOneAndUpdate(
            { shootId: id },
            { $set: { [field]: level } },
            { new: true }
        );
    } else if (idType === 'editId') {
        // Try EditProject first, then EditingTask
        updated = await EditProject.findOneAndUpdate(
            { editId: id },
            { $set: { [field]: level } },
            { new: true }
        );
        if (!updated) {
            updated = await EditingTask.findOneAndUpdate(
                { editId: id },
                { $set: { [field]: level } },
                { new: true }
            );
        }
    } else {
        // Default: try taskId first, then editId
        updated = await EditingTask.findOneAndUpdate(
            { taskId: id },
            { $set: { [field]: level } },
            { new: true }
        );
        if (!updated) {
            updated = await EditProject.findOneAndUpdate(
                { editId: id },
                { $set: { [field]: level } },
                { new: true }
            );
        }
    }

    if (!updated) {
        throw new ApiError(404, "Task or Project not found for reminder update");
    }

    return res.status(200).json(new ApiResponse(200, { updated }, "Reminder level updated"));
});

/**
 * POST /api/v1/editing/client-feedback
 * Called by n8n when a client clicks "I Need Changes" instead of directly incrementing revision_count.
 * Creates a Revision with segregationType='pending' and sets the task to 'Pending Segregation'.
 * The editor will then manually classify the feedback as a correction or revision.
 */
const receiveClientFeedback = asyncHandler(async (req, res) => {
    const body = req.body;
    const taskId = body.taskId || body.task_id || body.edit_id;
    const feedback = body.feedback;

    if (!taskId || !feedback) {
        throw new ApiError(400, "taskId and feedback are required");
    }

    // Find the task (EditingTask first, then EditProject)
    let task = await EditingTask.findOne({ taskId });
    let isProject = false;
    if (!task) {
        task = await EditProject.findOne({ editId: taskId });
        isProject = true;
    }
    if (!task) throw new ApiError(404, "Task or Project not found");

    // Determine current revision round (total revisions so far)
    const existingRevisions = await Revision.countDocuments({
        $or: [
            { taskId },
            { projectId: task.editId || task.taskId }
        ]
    });

    const revision = await Revision.create({
        projectId: isProject ? task.editId : task.taskId,
        taskId: isProject ? "" : task.taskId,
        clientName: body.clientName || task.clientName || '',
        editorName: body.editorName || task.assignedToName || task.editorName || '',
        revisionRound: existingRevisions + 1,
        feedback,
        feedbackGivenBy: body.feedbackGivenBy || 'Client',
        feedbackDate: new Date().toISOString(),
        segregationType: 'pending',
        timestamp: new Date().toISOString()
    });

    // Set task status to Pending Segregation (do NOT increment revisionCount)
    if (isProject) {
        await EditProject.findOneAndUpdate(
            { editId: taskId },
            { $set: { status: 'Pending Segregation' } }
        );
    } else {
        await EditingTask.findOneAndUpdate(
            { taskId },
            { $set: { status: 'Pending Segregation', managerComment: '' } }
        );
    }

    return res.status(201).json(new ApiResponse(201, { revision }, "Client feedback received — pending editor segregation"));
});

/**
 * PUT /api/v1/editing/segregate/:revisionId
 * Called by the editor to classify a pending feedback item as either a correction or a revision.
 * Body: { type: 'correction' | 'revision', taskId }
 *
 * If correction:
 *   - Increments correctionCount on task, sets status to 'Correction Requested'
 *   - Creates a Correction record
 *   - Updates revision.segregationType = 'correction'
 *
 * If revision:
 *   - Checks revisionCount vs maxFreeRevisions
 *   - Within limit: increments revisionCount, sets status to 'In Revision'
 *   - Exceeded: sets status to 'Pending Extra Revision Approval'
 *   - Updates revision.segregationType = 'revision'
 */
const segregateFeedback = asyncHandler(async (req, res) => {
    const { revisionId } = req.params;
    const { type, taskId } = req.body;

    if (!['correction', 'revision'].includes(type)) {
        throw new ApiError(400, "type must be 'correction' or 'revision'");
    }
    if (!taskId) {
        throw new ApiError(400, "taskId is required");
    }

    // Find the revision record
    const revision = await Revision.findById(revisionId);
    if (!revision) throw new ApiError(404, "Revision record not found");
    if (revision.segregationType !== 'pending') {
        throw new ApiError(400, "This feedback has already been classified");
    }

    // Find the task
    let task = await EditingTask.findOne({ taskId });
    let isProject = false;
    if (!task) {
        task = await EditProject.findOne({ editId: taskId });
        isProject = true;
    }
    if (!task) throw new ApiError(404, "Task not found for segregation");

    const editorName = req.user?.name || task.assignedToName || '';
    const now = new Date();

    const actualTargetId = (revision.taskId && revision.taskId.startsWith('TASK_')) ? revision.taskId : revision.projectId;

    // Update revision record AND any identical duplicates
    await Revision.updateMany({
        $or: [
            { projectId: actualTargetId },
            { taskId: actualTargetId }
        ],
        feedback: revision.feedback,
        segregationType: 'pending'
    }, {
        $set: {
            segregationType: type,
            segregatedAt: now,
            segregatedByName: editorName
        }
    });

    // Check if there are still other pending revisions for this task
    const stillPending = await Revision.countDocuments({
        $or: [
            { taskId },
            { projectId: task.editId || task.taskId || taskId }
        ],
        segregationType: 'pending',
        feedback: { $ne: revision.feedback } // exclude all with same feedback
    });

    let updatedTask;
    let extraRevisionNeeded = false;

    if (type === 'correction') {
        // Increment correctionCount, set status to Correction Requested immediately
        // but if it's already In Revision, keep that status (Revision > Correction)
        let newStatus = 'Correction Requested';
        if (task.status === 'In Revision' || task.status === 'Pending Extra Revision Approval') {
            newStatus = task.status;
        }
        
        if (isProject) {
            updatedTask = await EditProject.findOneAndUpdate(
                { editId: taskId },
                { $inc: { correctionCount: 1 }, $set: { status: newStatus } },
                { new: true }
            );
        } else {
            updatedTask = await EditingTask.findOneAndUpdate(
                { taskId },
                { $inc: { correctionCount: 1 }, $set: { status: newStatus } },
                { new: true }
            );
        }

        // Create a Correction record
        await Correction.create({
            projectId: task.editId || task.taskId || taskId,
            editingTaskId: task.taskId || taskId,
            editorId: '',
            editorName: task.assignedToName || task.editorName || '',
            raisedBy: req.user?._id || 'editor',
            raisedByName: editorName,
            note: revision.feedback,
            round: (updatedTask?.correctionCount || 1)
        });

    } else if (type === 'revision') {
        const currentRevisionCount = task.revisionCount || 0;
        const maxFree = task.maxFreeRevisions || 2;
        const newRevisionCount = currentRevisionCount + 1;

        if (newRevisionCount > maxFree) {
            // Exceeds free revisions
            extraRevisionNeeded = true;
            const newStatus = 'Pending Extra Revision Approval';
            if (isProject) {
                updatedTask = await EditProject.findOneAndUpdate(
                    { editId: taskId },
                    { $set: { revisionCount: newRevisionCount, status: newStatus } },
                    { new: true }
                );
            } else {
                updatedTask = await EditingTask.findOneAndUpdate(
                    { taskId },
                    { $set: { revisionCount: newRevisionCount, status: newStatus } },
                    { new: true }
                );
            }
        } else {
            // Within free revisions
            const newStatus = 'In Revision';
            if (isProject) {
                updatedTask = await EditProject.findOneAndUpdate(
                    { editId: taskId },
                    { $set: { revisionCount: newRevisionCount, status: newStatus } },
                    { new: true }
                );
            } else {
                updatedTask = await EditingTask.findOneAndUpdate(
                    { taskId },
                    { $set: { revisionCount: newRevisionCount, status: newStatus } },
                    { new: true }
                );
            }
        }
    }

    return res.status(200).json(new ApiResponse(200, {
        task: updatedTask,
        segregationType: type,
        extraRevisionNeeded,
        stillPendingCount: stillPending
    }, `Feedback classified as ${type} successfully`));
});

/**
 * POST /api/v1/editing/segregate/:revisionId/split
 * Splits a single pending feedback item into multiple pending feedback items.
 * Body: { items: string[] }
 */
const splitFeedback = asyncHandler(async (req, res) => {
    const { revisionId } = req.params;
    const { items } = req.body;

    if (!Array.isArray(items) || items.length === 0) {
        throw new ApiError(400, "Items array is required and cannot be empty");
    }

    const revision = await Revision.findById(revisionId);
    if (!revision) throw new ApiError(404, "Revision record not found");
    if (revision.segregationType !== 'pending') {
        throw new ApiError(400, "Only pending feedback can be split");
    }

    // Create a new Revision record for each item
    const newRevisions = [];
    const now = new Date().toISOString();
    
    for (const text of items) {
        if (!text.trim()) continue;
        newRevisions.push({
            projectId: revision.projectId,
            taskId: revision.taskId,
            clientName: revision.clientName,
            editorName: revision.editorName,
            revisionRound: revision.revisionRound,
            feedback: text.trim(),
            feedbackGivenBy: revision.feedbackGivenBy,
            feedbackDate: revision.feedbackDate,
            updatedDraftLink: revision.updatedDraftLink,
            status: revision.status,
            timestamp: now,
            segregationType: 'pending'
        });
    }

    if (newRevisions.length === 0) {
        throw new ApiError(400, "No valid text items provided");
    }

    const createdRevisions = await Revision.insertMany(newRevisions);
    
    const actualTargetId = (revision.taskId && revision.taskId.startsWith('TASK_')) ? revision.taskId : revision.projectId;

    // Delete the original single revision AND any identical duplicates
    await Revision.deleteMany({
        $or: [
            { projectId: actualTargetId },
            { taskId: actualTargetId }
        ],
        feedback: revision.feedback,
        segregationType: 'pending'
    });

    return res.status(200).json(new ApiResponse(200, {
        revisions: createdRevisions
    }, "Feedback split successfully"));
});

export { getEditingData, getEditorWorkload, updateTask, addRevision, assignTasks, createProject, getProjects, getProjectById, updateProject, createTask, getTaskById, updateTaskById, createRevision, getReminderCandidates, updateReminderLevel, receiveClientFeedback, segregateFeedback, splitFeedback };
