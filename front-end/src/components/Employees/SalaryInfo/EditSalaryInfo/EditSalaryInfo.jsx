import React, { useEffect, useMemo, useState } from "react";
import {
  Form,
  Input,
  Button,
  Select,
  InputNumber,
  Row,
  Col,
  Tooltip,
  Typography,
} from "antd";
import { InfoCircleOutlined, UndoOutlined } from "@ant-design/icons";
import axiosInstance from "../../../../api/axiosInstance";
import { secureGet } from "../../../../../utils/secureStorage";
import { swalSuccess, swalError } from "../../../../utils/swalHelper";
import usePayrollRules from "../../../../hooks/usePayrollRules";

const { Option } = Select;
const { Text } = Typography;

/** Round money to two places without the floating-point tail. */
const money2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const EditSalaryInfo = ({ onClose, salaryData }) => {
  const [form] = Form.useForm();

  const currentUser = secureGet("user");
  const showSalaryAmounts = currentUser?.showSalaryAmounts ?? true;

  // The divisors come from Payroll Settings, never from a literal here: the
  // server's payroll engine derives the daily rate as monthly ÷
  // workingDaysPerMonth, and a hard-coded 22 in this form would silently
  // disagree with it the moment the office changed the setting.
  const { rules } = usePayrollRules();
  const { cutoffsPerMonth, workingDaysPerMonth } = rules;

  // Once the daily rate has been typed by hand it is no longer recomputed.
  // Without this, editing the monthly rate afterwards would silently discard a
  // deliberately entered figure.
  const [dailyRateManual, setDailyRateManual] = useState(false);

  const computeDaily = useMemo(
    () => (monthly) => money2((Number(monthly) || 0) / (workingDaysPerMonth || 1)),
    [workingDaysPerMonth]
  );
  const computeCutoff = useMemo(
    () => (monthly) => money2((Number(monthly) || 0) / (cutoffsPerMonth || 1)),
    [cutoffsPerMonth]
  );

  useEffect(() => {
    if (!salaryData) return;
    const monthly = salaryData.ratePerMonth || 0;
    const stored = Number(salaryData.dailyRate) || 0;
    const computed = computeDaily(monthly);
    // A stored value that does not match the formula was entered deliberately,
    // so it is preserved and the field opens in manual mode.
    const isManual = stored > 0 && Math.abs(stored - computed) > 0.01;

    setDailyRateManual(isManual);
    form.setFieldsValue({
      ...salaryData,
      employeeId: salaryData.employeeId._id,
      cutOffRate: computeCutoff(monthly),
      dailyRate: isManual ? stored : computed,
    });
  }, [salaryData, form, computeDaily, computeCutoff]);

  const onFinish = async (values) => {
    try {
      const res = await axiosInstance.put(
        `/employee-salaries/${salaryData._id}`,
        values
      );
      // The server brings saved payroll back into line with the new rate and
      // reports what it did. Saying so here is the point: HR needs to know that
      // an approved period was flagged rather than silently updated.
      const sync = res.data?.payrollSync;
      swalSuccess(
        sync
          ? `Employee salary information updated. Payroll: ${sync}`
          : "Employee salary information updated successfully!"
      );
      onClose();
    } catch (error) {
      console.error("Failed to update employee salary:", error);
      swalError(
        error.response?.data?.message ||
          "Failed to update employee salary information."
      );
    }
  };

  const handleFormValuesChange = (changedValues) => {
    if (changedValues.dailyRate !== undefined) {
      // Typed directly: from here on the field is the user's, not the formula's.
      setDailyRateManual(true);
      return;
    }
    if (changedValues.ratePerMonth !== undefined) {
      const monthly = changedValues.ratePerMonth || 0;
      const next = { cutOffRate: computeCutoff(monthly) };
      if (!dailyRateManual) next.dailyRate = computeDaily(monthly);
      form.setFieldsValue(next);
    }
  };

  /** Put the daily rate back under the formula. */
  const resetDailyRate = () => {
    setDailyRateManual(false);
    form.setFieldsValue({
      dailyRate: computeDaily(form.getFieldValue("ratePerMonth")),
    });
  };

  const salaryType = salaryData?.salaryType;

  return (
    <Form
      form={form}
      layout="vertical"
      onFinish={onFinish}
      onValuesChange={handleFormValuesChange}
    >
      <Form.Item label="Employee">
        <Input value={salaryData?.employeeId?.name} disabled />
      </Form.Item>

      {salaryType === "Contract of Service" ? (
        <>
          <Row gutter={16}>
            <Col span={8}>
              <Form.Item label="Rate per Month" name="ratePerMonth">
                <InputNumber
                  min={0}
                  formatter={(value) =>
                    showSalaryAmounts
                      ? `₱ ${value}`.replace(/\B(?=(\d{3})+(?!\d))/g, ",")
                      : "*****"
                  }
                  parser={(value) => value.replace(/₱\s?|(,*)/g, "")}
                  style={{ width: "100%" }}
                  disabled={!showSalaryAmounts}
                />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item label="Cut off Rate" name="cutOffRate">
                <InputNumber
                  min={0}
                  formatter={(value) =>
                    showSalaryAmounts
                      ? `₱ ${value}`.replace(/\B(?=(\d{3})+(?!\d))/g, ",")
                      : "*****"
                  }
                  parser={(value) => value.replace(/₱\s?|(,*)/g, "")}
                  style={{ width: "100%" }}
                  disabled
                />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item
                label={
                  <span>
                    Daily Rate{" "}
                    <Tooltip
                      title={`Computed as the monthly rate ÷ ${workingDaysPerMonth} working days per month, from Payroll Settings. Type over it to set a different figure.`}
                    >
                      <InfoCircleOutlined style={{ color: "#8c8c8c" }} />
                    </Tooltip>
                  </span>
                }
                name="dailyRate"
                extra={
                  <span style={{ fontSize: 11 }}>
                    {dailyRateManual ? (
                      <>
                        <Text type="warning">Manually set.</Text>{" "}
                        <Button
                          type="link"
                          size="small"
                          icon={<UndoOutlined />}
                          onClick={resetDailyRate}
                          style={{ padding: 0, height: "auto", fontSize: 11 }}
                        >
                          Use computed ({showSalaryAmounts
                            ? `₱${computeDaily(form.getFieldValue("ratePerMonth")).toLocaleString()}`
                            : "*****"}
                          )
                        </Button>
                      </>
                    ) : (
                      <Text type="secondary">
                        Auto-computed ÷ {workingDaysPerMonth} days — editable
                      </Text>
                    )}
                  </span>
                }
              >
                <InputNumber
                  min={0}
                  step={0.01}
                  precision={2}
                  formatter={(value) =>
                    showSalaryAmounts
                      ? `₱ ${value}`.replace(/\B(?=(\d{3})+(?!\d))/g, ",")
                      : "*****"
                  }
                  parser={(value) => value.replace(/₱\s?|(,*)/g, "")}
                  style={{ width: "100%" }}
                  disabled={!showSalaryAmounts}
                />
              </Form.Item>
            </Col>
          </Row>

          {/* Said plainly, because an editable money field that does not change
              pay is exactly the kind of thing that gets misread. Payroll always
              re-derives the daily rate from the monthly rate and the configured
              working days; this stored figure is reference data shown on the
              salary list and reports. */}
          <div
            style={{
              display: "flex",
              gap: 6,
              alignItems: "flex-start",
              marginTop: -8,
              marginBottom: 12,
              fontSize: 11,
            }}
          >
            <InfoCircleOutlined style={{ color: "#1677ff", marginTop: 3 }} />
            <Text type="secondary" style={{ fontSize: 11 }}>
              Payroll computes the daily rate itself from the monthly rate ÷{" "}
              {workingDaysPerMonth} working days, so a value entered here is kept
              for reference and does not change what an employee is paid. To
              change pay, adjust the monthly rate — or use an HR override on the
              payroll run itself.
            </Text>
          </div>
        </>
      ) : (
        // Render fields for Regular employees
        <>
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item label="Rate per Month" name="ratePerMonth">
                <InputNumber
                  min={0}
                  formatter={(value) =>
                    showSalaryAmounts
                      ? `₱ ${value}`.replace(/\B(?=(\d{3})+(?!\d))/g, ",")
                      : "*****"
                  }
                  parser={(value) => value.replace(/₱\s?|(,*)/g, "")}
                  style={{ width: "100%" }}
                  disabled={!showSalaryAmounts}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item label="Cut off Rate" name="cutOffRate">
                <InputNumber
                  min={0}
                  formatter={(value) =>
                    showSalaryAmounts
                      ? `₱ ${value}`.replace(/\B(?=(\d{3})+(?!\d))/g, ",")
                      : "*****"
                  }
                  parser={(value) => value.replace(/₱\s?|(,*)/g, "")}
                  style={{ width: "100%" }}
                  disabled
                />
              </Form.Item>
            </Col>
          </Row>

          <Form.Item label="Payroll Type" name="payrollType">
            <Select>
              <Option value="monthly">Monthly</Option>
              <Option value="semi-monthly">Semi-Monthly</Option>
              <Option value="weekly">Weekly</Option>
              <Option value="daily">Daily</Option>
            </Select>
          </Form.Item>
        </>
      )}

      <Form.Item>
        <Button type="primary" htmlType="submit" style={{ marginRight: 8 }}>
          Update Salary Info
        </Button>
        <Button onClick={onClose}>Cancel</Button>
      </Form.Item>
    </Form>
  );
};

export default EditSalaryInfo;
