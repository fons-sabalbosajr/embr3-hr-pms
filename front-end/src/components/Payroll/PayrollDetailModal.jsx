import { Modal, Button, Space } from "antd";
import { FileExcelOutlined, WalletOutlined } from "@ant-design/icons";
import PayrollDetailContent from "./PayrollDetailContent";
import { exportEmployeePayrollToExcel } from "../../../utils/exportPayroll";

export default function PayrollDetailModal({ open, onClose, row, meta, loading }) {
  return (
    <Modal
      open={open}
      onCancel={onClose}
      width={1200}
      style={{ top: 20 }}
      classNames={{ body: "payroll-modal-body" }}
      styles={{ body: { maxHeight: "calc(100vh - 170px)", overflowY: "auto", overflowX: "hidden", paddingRight: 4 } }}
      title={
        <Space size={8} align="center">
          <WalletOutlined />
          <span style={{ fontWeight: 600 }}>
            {row ? `Payroll Summary — ${row.name}` : "Payroll Details"}
          </span>
        </Space>
      }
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
