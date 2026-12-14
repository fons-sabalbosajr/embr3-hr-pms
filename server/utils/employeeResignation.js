import Employee from "../models/Employee.js";
import Training from "../models/Training.js";
import AuditLog from "../models/AuditLog.js";

/**
 * Mark an employee as resigned, the one way every caller does it.
 *
 * Used by PUT /api/employees/:id/resign and by the developer's "Remove account"
 * flow (POST /api/users/:userId/remove), which moves the HR user's employee
 * record to Resigned Employees as it deletes the login.
 *
 * - Sets isResigned / resignedAt / resignedReason.
 * - Graylists the employee in every training they took part in.
 * - Writes the `employee:resign` audit entry (`source` in details tells the two
 *   callers apart).
 *
 * @param {string|import("mongoose").Types.ObjectId} employeeId
 * @param {{ resignedAt?: Date|string, reason?: string, source?: string }} opts
 * @param {{ _id?: any, name?: string, email?: string }} caller
 * @returns {Promise<object|null>} the updated employee, or null if not found
 */
export const markEmployeeResigned = async (employeeId, opts = {}, caller = {}) => {
  const { resignedAt, reason, source } = opts;
  const when = resignedAt ? new Date(resignedAt) : new Date();
  const update = {
    isResigned: true,
    resignedAt: Number.isNaN(when.getTime()) ? new Date() : when,
    resignedReason: reason || undefined,
  };

  const employee = await Employee.findByIdAndUpdate(
    employeeId,
    { $set: update },
    { new: true }
  );
  if (!employee) return null;

  // Graylist trainings: mark participant as resigned
  try {
    if (employee.empId) {
      await Training.updateMany(
        { "participants.empId": employee.empId },
        { $set: { "participants.$[elem].resigned": true } },
        { arrayFilters: [{ "elem.empId": employee.empId }] }
      );
    }
  } catch (e) {
    console.error("Failed to graylist trainings for resigned employee", e);
  }

  try {
    await AuditLog.create({
      action: "employee:resign",
      performedBy: caller?._id,
      performedByName: caller?.name || caller?.email,
      details: {
        employeeId: employee._id,
        empId: employee.empId,
        name: employee.name,
        resignedAt: employee.resignedAt,
        reason: employee.resignedReason,
        ...(source ? { source } : {}),
      },
    });
  } catch (e) {
    /* non-fatal */
  }

  return employee;
};
