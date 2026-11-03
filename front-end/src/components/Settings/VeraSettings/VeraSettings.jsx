import { useEffect, useState } from "react";
import {
  Card,
  Form,
  Input,
  InputNumber,
  Select,
  Switch,
  Button,
  Row,
  Col,
  Divider,
  Typography,
  Spin,
  Alert,
  Space,
  Tag,
  Descriptions,
  Statistic,
  Tooltip,
  Tabs,
} from "antd";
import {
  SaveOutlined,
  ReloadOutlined,
  RobotOutlined,
  ApiOutlined,
  ThunderboltOutlined,
  CheckCircleTwoTone,
  CloseCircleTwoTone,
  WarningOutlined,
  FileSearchOutlined,
  DashboardOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import { VeraFlame } from "../../Vera/VeraMark";
import { useTheme } from "../../../context/ThemeContext";
import VeraModels from "./VeraModels";

import {
  getVeraConfig,
  updateVeraConfig,
  testVeraConnection,
  getVeraUsage,
} from "../../../api/veraAPI";
import VeraLogs from "./VeraLogs";
import useNotify from "../../../hooks/useNotify";

const { Paragraph, Text } = Typography;

/**
 * VERA configuration — Administration & Settings.
 *
 * The API key is deliberately NOT editable here. It is read only from the
 * server environment, so it can never be read back through the API, leaked to
 * the browser, or exported with a database backup. This page reports whether the
 * server found a key and which variable it expects.
 */
export default function VeraSettings() {
  const { message } = useNotify();
  const [form] = Form.useForm();
  const providerChoice = Form.useWatch("provider", form);
  const mode = useTheme()?.theme === "dark" ? "dark" : "light";
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [status, setStatus] = useState(null);
  const [providers, setProviders] = useState([]);
  const [usage, setUsage] = useState(null);
  const [testResult, setTestResult] = useState(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await getVeraConfig();
      form.setFieldsValue(res.config || {});
      setStatus(res.status || null);
      setProviders(res.providers || []);
    } catch (err) {
      message.error(err?.response?.data?.message || "Failed to load assistant settings");
    } finally {
      setLoading(false);
    }
    // Usage is supplementary — a failure must not block the settings form.
    try {
      const u = await getVeraUsage();
      setUsage(u.data || null);
    } catch {
      setUsage(null);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onSave = async () => {
    let values;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    setSaving(true);
    try {
      const res = await updateVeraConfig(values);
      setStatus(res.status || null);
      message.success("Assistant settings saved.");
    } catch (err) {
      message.error(err?.response?.data?.message || "Failed to save assistant settings");
    } finally {
      setSaving(false);
    }
  };

  const onTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await testVeraConnection();
      setTestResult({ ok: true, ...res });
      message.success(`Connected to ${res.model}.`);
      await load();
    } catch (err) {
      const data = err?.response?.data;
      setTestResult({ ok: false, message: data?.message || "The connection test failed.", code: data?.code });
      message.error(data?.message || "The connection test failed.");
    } finally {
      setTesting(false);
    }
  };

  const selectedProvider = providers.find((p) => p.value === (providerChoice || status?.provider || "groq"));

  const configurationTab = (
    <Spin spinning={loading}>
      <Card
        className="vera-settings"
        title={
          <Space>
            <VeraFlame size={24} state={status?.operational ? "burning" : "breathing"} theme={mode} glow={false} label="" />
            <span>VERA Assistant</span>
            {status ? (
              <Tag color={status.operational ? "green" : status.enabled ? "gold" : "default"}>
                {status.operational
                  ? "Operational"
                  : status.enabled
                    ? "Help library only"
                    : "Off"}
              </Tag>
            ) : null}
          </Space>
        }
        extra={
          <Space>
            <Button
              icon={<ApiOutlined />}
              loading={testing}
              onClick={onTest}
              disabled={loading || saving || !status?.keyConfigured}
            >
              Test connection
            </Button>
            <Button icon={<ReloadOutlined />} onClick={load} disabled={loading || saving}>
              Reset
            </Button>
          </Space>
        }
      >
        <Paragraph type="secondary">
          VERA is the in-app assistant. It answers questions about how the DTRMS works — where to
          find a page, how payroll is computed, why a day was deducted — grounded in a built-in help
          library. It <Text strong>cannot read any employee, salary or payroll record</Text>, and
          nothing but the typed question, the recent conversation and the name of the current page is
          ever sent to the model provider.
        </Paragraph>

        {/* ── Server-side status ── */}
        {status ? (
          <>
            <Alert
              style={{ marginBottom: 12 }}
              type={
                status.operational
                  ? "success"
                  : status.keyConfigured || status.enabled
                    ? "warning"
                    : "info"
              }
              showIcon
              message={
                status.operational
                  ? "VERA is answering with the AI model."
                  : status.enabled
                    ? "VERA is answering from the built-in help library only."
                    : "VERA is turned off."
              }
              description={
                <div style={{ fontSize: 12 }}>
                  {!status.masterEnabled ? (
                    <div>
                      • The server environment switch <Text code>VERA_ENABLED</Text> is not set to{" "}
                      <Text code>true</Text>, so no model call can be made. This is the master
                      switch — the toggle below cannot override it.
                    </div>
                  ) : null}
                  {!status.keyConfigured ? (
                    <div>
                      • No API key found. Set <Text code>{status.keyEnvVar}</Text> in the server
                      environment (<Text code>server/.env</Text>) and restart the server.
                    </div>
                  ) : null}
                  {status.masterEnabled && status.keyConfigured && !status.enabled ? (
                    <div>• The key and master switch are ready — turn VERA on below.</div>
                  ) : null}
                  {status.operational ? (
                    <div>
                      • Using <Text strong>{status.providerLabel}</Text> with model{" "}
                      <Text code>{status.model}</Text>.
                    </div>
                  ) : null}
                  {status.configuredProvider && status.configuredProvider !== status.provider ? (
                    <div>
                      • The saved provider has no key on this server, so VERA is using{" "}
                      <Text strong>{status.providerLabel}</Text>, which does.
                    </div>
                  ) : null}
                </div>
              }
            />

            <Descriptions size="small" column={{ xs: 1, sm: 2, lg: 3 }} bordered style={{ marginBottom: 16 }}>
              <Descriptions.Item label="Master switch (env)">
                {status.masterEnabled ? (
                  <Space size={4}><CheckCircleTwoTone twoToneColor="#52c41a" /> VERA_ENABLED=true</Space>
                ) : (
                  <Space size={4}><CloseCircleTwoTone twoToneColor="#cf1322" /> not enabled</Space>
                )}
              </Descriptions.Item>
              <Descriptions.Item label="API key">
                {status.keyConfigured ? (
                  <Tooltip title="Read from the server environment. The key is never stored in the database and never sent to the browser.">
                    <Space size={4}>
                      <CheckCircleTwoTone twoToneColor="#52c41a" />
                      <Text style={{ fontSize: 12 }}>{status.keyHint}</Text>
                    </Space>
                  </Tooltip>
                ) : (
                  <Space size={4}>
                    <CloseCircleTwoTone twoToneColor="#cf1322" />
                    <Text code style={{ fontSize: 11 }}>{status.keyEnvVar}</Text>
                  </Space>
                )}
              </Descriptions.Item>
              <Descriptions.Item label="Effective model">
                <Text code style={{ fontSize: 11 }}>{status.model}</Text>
              </Descriptions.Item>
              <Descriptions.Item label="Last successful call">
                {status.lastSuccessfulConnectionAt
                  ? dayjs(status.lastSuccessfulConnectionAt).format("MMM D, YYYY h:mm A")
                  : "—"}
              </Descriptions.Item>
              <Descriptions.Item label="Last error" span={2}>
                {status.lastError ? (
                  <Space size={4}>
                    <WarningOutlined style={{ color: "#d46b08" }} />
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      {status.lastError}
                      {status.lastErrorAt
                        ? ` (${dayjs(status.lastErrorAt).format("MMM D, h:mm A")})`
                        : ""}
                    </Text>
                  </Space>
                ) : (
                  "—"
                )}
              </Descriptions.Item>
            </Descriptions>
          </>
        ) : null}

        {testResult ? (
          <Alert
            style={{ marginBottom: 16 }}
            type={testResult.ok ? "success" : "error"}
            showIcon
            closable
            onClose={() => setTestResult(null)}
            message={
              testResult.ok
                ? `Model replied in ${testResult.durationMs} ms`
                : "Connection test failed"
            }
            description={
              testResult.ok ? (
                <span style={{ fontSize: 12 }}>
                  {testResult.provider} · {testResult.model} · reply “{testResult.reply}” ·{" "}
                  {testResult.inputTokens + testResult.outputTokens} tokens
                </span>
              ) : (
                <span style={{ fontSize: 12 }}>{testResult.message}</span>
              )
            }
          />
        ) : null}

        <Form form={form} layout="vertical" disabled={saving}>
          <Divider orientation="left">Availability</Divider>
          <Row gutter={16}>
            <Col xs={24} sm={12} md={6}>
              <Form.Item
                name="enabled"
                label="VERA enabled (staff)"
                valuePropName="checked"
                tooltip="Turning this off hides the assistant and stops the chat endpoint answering."
              >
                <Switch checkedChildren="On" unCheckedChildren="Off" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={6}>
              <Form.Item
                name="showLauncher"
                label="Show the floating launcher"
                valuePropName="checked"
                tooltip="When off, VERA stays available but the launcher button is hidden."
              >
                <Switch checkedChildren="Shown" unCheckedChildren="Hidden" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={6}>
              <Form.Item
                name="sendPageContext"
                label="Send the current page name"
                valuePropName="checked"
                tooltip="Lets VERA tailor guidance to the page the user is on. Only the page NAME is sent — never the data on it."
              >
                <Switch checkedChildren="Yes" unCheckedChildren="No" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={6}>
              <Form.Item
                name="developerMode"
                label="Developer answers"
                valuePropName="checked"
                tooltip="Answers verified developer accounts from the technical knowledge base as well. Credentials and secrets stay blocked for every role."
              >
                <Switch checkedChildren="On" unCheckedChildren="Off" />
              </Form.Item>
            </Col>
          </Row>

          <Divider orientation="left">Public Pages (no sign-in)</Divider>
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 12 }}
            message="This one switch covers every page a visitor can reach without signing in"
            description={
              <>
                That is the <strong>employee request portal</strong> (payslip and DTR
                requests) and the <strong>sign-in page</strong>. Both use the same
                narrow knowledge base and the same guards: VERA has no database
                access there, refuses every record lookup and every internal-system
                topic, will not confirm whether any account or username exists, and
                warns instead of accepting a password that is typed in. It answers
                process questions only — how to submit a request, how to register,
                what pending approval means, how to reset a password.
              </>
            }
          />
          <Row gutter={16}>
            <Col xs={24} md={8}>
              <Form.Item
                name="publicEnabled"
                label="Assistant on public pages"
                valuePropName="checked"
                tooltip="The only unauthenticated VERA surfaces: the request portal and the sign-in page. Off by default — enabling it is a conscious decision."
              >
                <Switch checkedChildren="Enabled" unCheckedChildren="Disabled" />
              </Form.Item>
            </Col>
            <Col xs={24} md={16}>
              <Form.Item
                name="publicWelcomeMessage"
                label="Portal welcome message"
                tooltip="Shown when a visitor opens the assistant on the request portal. Blank uses the default."
              >
                <Input.TextArea rows={2} maxLength={600} showCount allowClear />
              </Form.Item>
            </Col>
          </Row>
          <Alert
            type="warning"
            showIcon
            style={{ marginBottom: 16 }}
            message="What the portal assistant can and cannot do"
            description={
              <span style={{ fontSize: 12 }}>
                Visitors to the payslip / DTR request pages are <Text strong>not signed in and not
                identified</Text>, so the portal assistant runs on a separate, deliberately narrow
                knowledge base: how to submit a request, what the form needs, why a month may be
                unavailable, and who to contact. The server refuses{" "}
                <Text strong>every record lookup</Text> (&ldquo;what is my salary&rdquo;,
                &ldquo;is my request approved&rdquo;) and{" "}
                <Text strong>every internal topic</Text> (payroll rules, deductions, settings)
                before a model is ever reached, and it is rate limited by IP rather than by user.
              </span>
            }
          />

          <Divider orientation="left">Model</Divider>
          <Row gutter={16}>
            <Col xs={24} md={8}>
              <Form.Item
                name="provider"
                label="Provider"
                tooltip="Each provider reads its own API key from its own environment variable."
              >
                <Select
                  options={providers.map((p) => ({
                    value: p.value,
                    label: `${p.label} — ${p.envKey}`,
                  }))}
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item
                name="model"
                label="Model"
                tooltip="Leave blank to use the model set in the server environment."
              >
                <Input
                  allowClear
                  placeholder={selectedProvider?.defaultModel || "provider default"}
                />
              </Form.Item>
            </Col>
            <Col xs={12} md={4}>
              <Form.Item name="maxTokens" label="Max reply tokens">
                <InputNumber min={64} max={8192} step={64} style={{ width: "100%" }} />
              </Form.Item>
            </Col>
            <Col xs={12} md={4}>
              <Form.Item
                name="temperature"
                label="Temperature"
                tooltip="Lower is more consistent. 0.2 is a good default for help answers."
              >
                <InputNumber min={0} max={1} step={0.1} style={{ width: "100%" }} />
              </Form.Item>
            </Col>
          </Row>

          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 16 }}
            message="Where the API key goes"
            description={
              <span style={{ fontSize: 12 }}>
                The key is <Text strong>not</Text> configurable on this page by design. Put it in{" "}
                <Text code>server/.env</Text> as{" "}
                <Text code>{selectedProvider?.envKey || "GROQ_API_KEY"}</Text>, add{" "}
                <Text code>VERA_ENABLED=true</Text>, and restart the server. Keeping it in the
                environment means it can never be read back through the API, shown in the browser,
                or copied out with a database backup.
              </span>
            }
          />

          <Divider orientation="left">Model Router</Divider>
          <Row gutter={16}>
            <Col xs={24} sm={12} md={6}>
              <Form.Item
                name="modelRouting"
                label="Light model for short questions"
                valuePropName="checked"
                tooltip="A short standalone question goes to the provider's light model first — faster, and it spares the main model's quota."
              >
                <Switch />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={6}>
              <Form.Item
                name="crossProviderFallback"
                label="Fall over to other providers"
                valuePropName="checked"
                tooltip="When every model of the selected provider is resting (quota used up, overloaded, slow), try another provider that has a key — free before paid."
              >
                <Switch />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={6}>
              <Form.Item
                name="semanticCache"
                label="Answer repeats from memory"
                valuePropName="checked"
                tooltip="A standalone question close to one already answered — for the same kind of account and page — is answered without a model call. Never one with payroll figures, never a follow-up."
              >
                <Switch />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={6}>
              <Form.Item
                name="chatModelChoice"
                label="Developer picks the model in chat"
                valuePropName="checked"
                tooltip="Shows a model menu in the chat for the developer account only. Everyone else always gets VERA's choice."
              >
                <Switch />
              </Form.Item>
            </Col>
          </Row>

          <Divider orientation="left">Limits &amp; Behaviour</Divider>
          <Row gutter={16}>
            <Col xs={12} md={6}>
              <Form.Item
                name="perUserDailyLimit"
                label="Messages per user / day"
                tooltip="0 = unlimited. Protects against runaway cost from a single account."
              >
                <InputNumber min={0} max={10000} style={{ width: "100%" }} />
              </Form.Item>
            </Col>
            <Col xs={12} md={6}>
              <Form.Item name="requestTimeoutMs" label="Request timeout">
                <InputNumber
                  min={5000}
                  max={120000}
                  step={1000}
                  style={{ width: "100%" }}
                  addonAfter="ms"
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                name="welcomeMessage"
                label="Welcome message"
                tooltip="Shown when the chat is opened. Leave blank to use the default greeting."
              >
                <Input.TextArea rows={2} maxLength={600} showCount allowClear />
              </Form.Item>
            </Col>
          </Row>

          <Divider style={{ margin: "12px 0" }} />
          <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={onSave}>
            Save Assistant Settings
          </Button>
        </Form>

        {/* ── Usage ── */}
        {usage ? (
          <>
            <Divider orientation="left">Usage today</Divider>
            <Paragraph type="secondary" style={{ fontSize: 12 }}>
              Metadata only — no question or answer is ever stored, so none can be reported.
            </Paragraph>
            <Row gutter={[12, 12]}>
              <Col xs={12} sm={8} md={4}>
                <Card size="small">
                  <Statistic title="Messages today" value={usage.messagesToday} />
                </Card>
              </Col>
              <Col xs={12} sm={8} md={4}>
                <Card size="small">
                  <Statistic
                    title="Model answers"
                    value={usage.modelAnswersToday}
                    prefix={<ThunderboltOutlined />}
                  />
                </Card>
              </Col>
              <Col xs={12} sm={8} md={4}>
                <Card size="small">
                  <Statistic title="Input tokens" value={usage.inputTokensToday} />
                </Card>
              </Col>
              <Col xs={12} sm={8} md={4}>
                <Card size="small">
                  <Statistic title="Output tokens" value={usage.outputTokensToday} />
                </Card>
              </Col>
              <Col xs={24} sm={16} md={8}>
                <Card size="small">
                  <Text type="secondary" style={{ fontSize: 11 }}>
                    By role today
                  </Text>
                  <div style={{ marginTop: 6 }}>
                    {Object.keys(usage.byRole || {}).length ? (
                      <Space size={4} wrap>
                        {Object.entries(usage.byRole).map(([role, n]) => (
                          <Tag key={role}>
                            {role}: {n}
                          </Tag>
                        ))}
                      </Space>
                    ) : (
                      <Text type="secondary" style={{ fontSize: 12 }}>No messages yet</Text>
                    )}
                  </div>
                </Card>
              </Col>
            </Row>
            {usage.recentFailures?.length ? (
              <Alert
                type="warning"
                showIcon
                style={{ marginTop: 12 }}
                message={`${usage.recentFailures.length} recent connection test failure(s)`}
                description={
                  <div style={{ fontSize: 12 }}>
                    {usage.recentFailures.map((f, i) => (
                      <div key={i}>
                        {dayjs(f.at).format("MMM D, h:mm A")} — {f.code || "error"}
                        {f.by ? ` (${f.by})` : ""}
                      </div>
                    ))}
                  </div>
                }
              />
            ) : null}
          </>
        ) : null}
      </Card>
    </Spin>
  );

  // Configuration and the activity log are two jobs on one screen: set it up,
  // then see what it has been doing. Tabs keep both a click away without making
  // either page scroll past the other.
  return (
    <Tabs
      defaultActiveKey="configuration"
      items={[
        {
          key: "configuration",
          label: (
            <span>
              <RobotOutlined /> Configuration
            </span>
          ),
          children: configurationTab,
        },
        {
          key: "models",
          label: (
            <span>
              <DashboardOutlined /> Models &amp; usage
            </span>
          ),
          // Mounted only while open: it polls and listens for usage notices.
          children: <VeraModels />,
          destroyOnHidden: true,
        },
        {
          key: "logs",
          label: (
            <span>
              <FileSearchOutlined /> Activity Log
            </span>
          ),
          children: <VeraLogs />,
        },
      ]}
    />
  );
}
