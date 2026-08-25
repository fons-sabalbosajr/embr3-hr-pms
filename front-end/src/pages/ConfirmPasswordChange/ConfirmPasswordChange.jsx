import React, { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Form, Input, Button, Typography } from 'antd';
import { LockOutlined, CheckCircleOutlined } from '@ant-design/icons';
import axiosInstance from '../../api/axiosInstance';
import { swalSuccess, swalError } from "../../utils/swalHelper";
import emblogo from "../../assets/emblogo.svg";
import "../ResetPassword/resetpassword.css";

const { Title, Text } = Typography;

const ConfirmPasswordChange = () => {
  const { token } = useParams();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);

  const onFinish = async (values) => {
    if (values.newPassword !== values.confirmPassword) {
      swalError('New passwords do not match');
      return;
    }
    setLoading(true);
    try {
      await axiosInstance.post('/users/confirm-password-change', {
        token,
        newPassword: values.newPassword,
      });
      swalSuccess('Password changed successfully');
      navigate('/admin');
    } catch (err) {
      swalError(err.response?.data?.message || 'Failed to change password');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="rp-root">
      <div className="rp-card">
        <div className="rp-logo">
          <img src={emblogo} alt="EMB" />
        </div>
        <Title level={4} className="rp-title">Confirm Password Change</Title>
        <Text className="rp-subtitle">Enter your new password to complete the update.</Text>
        <Form layout="vertical" onFinish={onFinish} className="rp-form">
          <Form.Item
            label="New Password"
            name="newPassword"
            rules={[{ required: true, message: 'Please enter a new password' }]}
          >
            <Input.Password prefix={<LockOutlined />} placeholder="New password" size="large" />
          </Form.Item>
          <Form.Item
            label="Confirm New Password"
            name="confirmPassword"
            rules={[{ required: true, message: 'Please confirm the new password' }]}
          >
            <Input.Password prefix={<LockOutlined />} placeholder="Confirm password" size="large" />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={loading} block size="large" className="rp-btn">
            <CheckCircleOutlined /> Update Password
          </Button>
        </Form>
      </div>
    </div>
  );
};

export default ConfirmPasswordChange;
