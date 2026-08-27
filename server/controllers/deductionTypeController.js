import DeductionType from "../models/DeductionType.js";
import { recordAudit } from '../utils/auditHelper.js';

// Validate a deduction/credit payload. Returns an error message string, or null.
// Prevents negative percentages / amounts / credit days and malformed values.
const validateDeductionPayload = (b = {}) => {
  if (!b.name || !String(b.name).trim()) return "Name is required.";
  if (b.type && !["deduction", "incentive", "leaveCredit"].includes(b.type)) {
    return "Invalid type.";
  }
  const nonNeg = (v, label) => {
    if (v === undefined || v === null || v === "") return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) return `${label} must be a non-negative number.`;
    return null;
  };
  let e;
  if ((e = nonNeg(b.amount, "Amount"))) return e;
  if ((e = nonNeg(b.creditDays, "Credit days"))) return e;
  if (b.percentage !== undefined && b.percentage !== null && b.percentage !== "") {
    const p = Number(b.percentage);
    if (!Number.isFinite(p) || p < 0 || p > 100) return "Percentage must be between 0 and 100.";
  }
  // Which cut-off the deduction is collected on. Rejected rather than silently
  // coerced, so a bad value never quietly becomes "every" and double-deducts.
  if (b.cutoffApplication !== undefined && b.cutoffApplication !== null && b.cutoffApplication !== "") {
    if (!["every", "first", "second"].includes(b.cutoffApplication)) {
      return "Cut-off application must be every, first or second.";
    }
  }
  return null;
};

// @desc    Get all deduction types
// @route   GET /api/deduction-types
// @access  Private
export const getDeductionTypes = async (req, res) => {
  try {
    const deductionTypes = await DeductionType.find();
    res.status(200).json(deductionTypes);
  } catch (error) {
    res.status(500).json({ message: "Server Error" });
  }
};

// @desc    Create a deduction type
// @route   POST /api/deduction-types
// @access  Private
export const createDeductionType = async (req, res) => {
  try {
    const {
      name, description, type, calculationType, amount, percentage, formula,
      category, applicableTo, isDefault, enabled, perCutoff, effectiveDate, endDate,
      creditDays, unit, cutoffApplication,
    } = req.body;

    const err = validateDeductionPayload(req.body);
    if (err) return res.status(400).json({ message: err });

    const deductionType = new DeductionType({
      name,
      description,
      type,
      calculationType,
      amount,
      percentage,
      formula,
      category,
      applicableTo,
      isDefault,
      enabled,
      perCutoff,
      cutoffApplication,
      effectiveDate,
      endDate,
      creditDays,
      unit,
    });

    await deductionType.save();
    recordAudit('deduction:created', req, { id: String(deductionType._id), name });
    res.status(201).json(deductionType);
  } catch (error) {
    res.status(500).json({ message: "Server Error" });
  }
};

// @desc    Update a deduction type
// @route   PUT /api/deduction-types/:id
// @access  Private
export const updateDeductionType = async (req, res) => {
  try {
    const {
      name, description, type, calculationType, amount, percentage, formula,
      category, applicableTo, isDefault, enabled, perCutoff, effectiveDate, endDate,
      creditDays, unit, cutoffApplication,
    } = req.body;

    const err = validateDeductionPayload(req.body);
    if (err) return res.status(400).json({ message: err });

    const deductionType = await DeductionType.findById(req.params.id);

    if (!deductionType) {
      return res.status(404).json({ message: "Deduction type not found" });
    }

    deductionType.name = name;
    deductionType.description = description;
    deductionType.type = type;
    deductionType.calculationType = calculationType;
    deductionType.amount = amount;
    deductionType.formula = formula;
    if (percentage !== undefined) deductionType.percentage = percentage;
    if (category !== undefined) deductionType.category = category;
    if (applicableTo) deductionType.applicableTo = applicableTo;
    if (isDefault !== undefined) deductionType.isDefault = isDefault;
    if (enabled !== undefined) deductionType.enabled = enabled;
    if (perCutoff !== undefined) deductionType.perCutoff = perCutoff;
    if (cutoffApplication !== undefined) deductionType.cutoffApplication = cutoffApplication;
    if (effectiveDate !== undefined) deductionType.effectiveDate = effectiveDate;
    if (endDate !== undefined) deductionType.endDate = endDate;
    if (creditDays !== undefined) deductionType.creditDays = creditDays;
    if (unit !== undefined) deductionType.unit = unit;

    await deductionType.save();
    recordAudit('deduction:updated', req, { id: req.params.id, name });
    res.status(200).json(deductionType);
  } catch (error) {
    res.status(500).json({ message: "Server Error" });
  }
};

// @desc    Delete a deduction type
// @route   DELETE /api/deduction-types/:id
// @access  Private
export const deleteDeductionType = async (req, res) => {
  try {
    const deductionType = await DeductionType.findByIdAndDelete(req.params.id);
    if (!deductionType) {
      return res.status(404).json({ message: "Deduction type not found" });
    }
    recordAudit('deduction:deleted', req, { id: req.params.id, name: deductionType.name });
    res.json({ message: "Deduction type deleted successfully" });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};
