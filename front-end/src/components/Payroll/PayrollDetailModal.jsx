import { Modal, Button } from "antd";
import { FileExcelOutlined } from "@ant-design/icons";
import PayrollDetailContent from "./PayrollDetailContent";
import { exportEmployeePayrollToExcel } from "../../../utils/exportPayroll";

export default function PayrollDetailModal({ open, onClose, row, meta, loading }) {
  return (
    <Modal
      open={open}
      onCancel={onClose}
      width={1200}
      title={row ? `Payroll Summary — ${row.name}` : "Payroll Details"}
      loading={loading}
      footer={[
        <Button key="close" onClick={onClose}>
          Close
        </Button>,
        <Button
          key="export"
          type="primary"
          icon={<FileExcelOutlined />}
          disabled={!row || row.disabled}
          onClick={() => row && exportEmployeePayrollToExcel(row, meta)}
        >
          Export Rendered Hours
        </Button>,
      ]}
    >
      <PayrollDetailContent row={row} meta={meta} />
    </Modal>
  );
}
