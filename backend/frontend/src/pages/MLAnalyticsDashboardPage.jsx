import { useQuery } from '@tanstack/react-query';
import React, { useEffect, useState } from 'react';
import {
  Box, Backdrop, CircularProgress, Card, CardContent, Grid, Typography, Table, TableBody,
  TableCell, TableContainer, TableHead, TableRow, Chip, Skeleton, Tooltip, Alert,
  IconButton, Dialog, DialogTitle, DialogContent, Tabs, Tab, Button, useTheme
} from '@mui/material';
import {
  Assessment, ReportProblem, ErrorOutline,
  DragIndicator, OpenInFull, Close, BugReport, Description, History, Dashboard as DashboardIcon,
  ArrowForward, Shield, Speed, BubbleChart, Tune, AutoAwesome
} from '@mui/icons-material';
import api from '../api/axios';
import VulnerabilityPrioritizationModule from '../components/clustering/VulnerabilityPrioritizationModule';
import ReportAnomalyDetectionModule from '../components/clustering/ReportAnomalyDetectionModule';
import VulnerabilityClusteringModule from '../components/clustering/VulnerabilityClusteringModule';
import ReportClusteringModule from '../components/clustering/ReportClusteringModule';
import ClusteringHistoryModule from '../components/clustering/ClusteringHistoryModule';
import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, rectSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

function ChartCard({ title, icon, action, children, delay = 0, sx: sxProp = {}, onExpand, dragHandleProps = {} }) {
  const theme = useTheme();
  const isLight = theme.palette.mode === 'light';
  return (
    <Card className="fade-in-up" sx={{ animationDelay: `${delay}ms`, minHeight: 440, height: '100%', display: 'flex', flexDirection: 'column', ...sxProp }}>
      <CardContent sx={{ p: 2, pb: 1, display: 'flex', flexWrap: 'wrap', gap: 1, justifyContent: 'space-between', alignItems: 'center', borderBottom: isLight ? '1px solid rgba(15, 23, 42, 0.08)' : '1px solid rgba(255,255,255,0.05)' }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Box className="drag-handle" {...dragHandleProps} sx={{ cursor: 'grab', display: 'flex', alignItems: 'center', color: 'text.secondary', '&:active': { cursor: 'grabbing' } }}>
            <DragIndicator sx={{ fontSize: 20 }} />
          </Box>
          {icon && React.cloneElement(icon, { sx: { color: isLight ? '#174F84' : '#9ACBFF', fontSize: 20 } })}
          <Typography variant="h6" sx={{ fontWeight: 700, fontSize: '0.9rem' }}>
            {title}
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, ml: 'auto', flexWrap: 'wrap' }}>
          {action}
          {onExpand && (
            <IconButton size="small" aria-label={'Expand ' + title} onClick={onExpand} sx={{ color: 'text.secondary', '&:hover': { color: 'var(--action)', bgcolor: 'rgba(0,212,255,0.1)' } }}>
              <OpenInFull sx={{ fontSize: 18 }} />
            </IconButton>
          )}
        </Box>
      </CardContent>
      <Box sx={{ p: 2, flex: 1, display: 'flex', flexDirection: 'column', minHeight: 340, width: '100%' }}>
        {children}
      </Box>
    </Card>
  );
}

function SortableWidget({ id, children, md }) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    height: '100%', minHeight: 440, zIndex: transform ? 1 : 0,
    position: 'relative'
  };
  return (
    <Grid item xs={12} md={md} ref={setNodeRef} style={style}>
      {React.cloneElement(children, { dragHandleProps: { ...attributes, ...listeners } })}
    </Grid>
  );
}

export default function MLAnalyticsDashboardPage() {
  const theme = useTheme();
  const isLight = theme.palette.mode === 'light';
  const [anomalies, setAnomalies] = useState(null);
  const [prioritize, setPrioritize] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [expandedWidget, setExpandedWidget] = useState(null);
  const [currentTab, setCurrentTab] = useState(0);
  const initialWidgets = ['prioritize', 'anomalies'];
  const [widgets, setWidgets] = useState(initialWidgets);

  const widgetWidths = { prioritize: 6, anomalies: 6 };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const handleDragEnd = (event) => {
    const { active, over } = event;
    if (active.id !== over.id) {
      setWidgets((items) => {
        const oldIndex = items.indexOf(active.id);
        const newIndex = items.indexOf(over.id);
        return arrayMove(items, oldIndex, newIndex);
      });
    }
  };

  const { data, isFetching } = useQuery({
    queryKey: ['mlAnalyticsData'],
    queryFn: async () => {
      const [aRes, pRes] = await Promise.allSettled([
        api.get('/api/ml/anomalies'),
        api.get('/api/ml/prioritize')
      ]);
      return {
        anomalies: aRes.status === 'fulfilled' ? aRes.value.data : null,
        prioritize: pRes.status === 'fulfilled' ? pRes.value.data : null
      };
    },
    staleTime: 5 * 60 * 1000
  });

  useEffect(() => {
    if (data) {
      if (data.anomalies) setAnomalies(data.anomalies);
      if (data.prioritize) setPrioritize(data.prioritize);
      setLoading(false);
    }
  }, [data]);

  if (loading) {
    return (
      <Box>
        <Typography variant="h4" fontWeight={800} sx={{ mb: 4, color: 'text.primary'}}>
          Risk analysis
        </Typography>
        <Grid container spacing={3}>
          <Grid item xs={12} md={6}><Skeleton variant="rounded" height={420} sx={{ borderRadius: 3 }} /></Grid>
          <Grid item xs={12} md={6}><Skeleton variant="rounded" height={420} sx={{ borderRadius: 3 }} /></Grid>
        </Grid>
      </Box>
    );
  }

  const topTask = prioritize?.data?.[0];
  const evaluated = anomalies?.total_reports ?? anomalies?.data?.length;
  const flagged = anomalies?.anomalies_detected ?? (evaluated && anomalies?.data?.length === evaluated
    ? anomalies.data.filter(report => report.is_anomaly).length : null);

  const renderWidget = (key) => {
    switch(key) {
    case 'prioritize':
      return (
        <ChartCard
          title="Priority queue"
          icon={<ReportProblem />}
          delay={300}
          onExpand={() => setExpandedWidget('prioritize')}
          action={
            <Button
              size="small"
              variant="outlined"
              onClick={() => setCurrentTab(1)}
              endIcon={<ArrowForward sx={{ fontSize: 13 }} />}
              sx={{
                borderColor: 'rgba(0, 212, 255, 0.3)',
                bgcolor: 'rgba(0, 212, 255, 0.08)',
                color: 'var(--action)',
                fontWeight: 600,
                fontSize: '0.8125rem',
                py: 0.3,
                px: 1.2,
                borderRadius: 1.5,
                whiteSpace: 'nowrap',
                '&:hover': { bgcolor: 'rgba(0, 212, 255, 0.16)', borderColor: '#00D4FF' }
              }}
            >
              View all
            </Button>
          }
        >
          <Box sx={{ flex: 1, overflowY: 'auto', mb: 1 }}>
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ color: 'text.secondary', fontWeight: 800 }}>Vulnerability</TableCell>
                    <TableCell sx={{ color: 'text.secondary', fontWeight: 800 }}>CVSS</TableCell>
                    <TableCell sx={{ color: 'text.secondary', fontWeight: 800 }}>Days open</TableCell>
                    <TableCell sx={{ color: 'text.secondary', fontWeight: 800 }}>Priority score</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {(!prioritize?.data || prioritize.data.length === 0) ? (
                    <TableRow><TableCell colSpan={4} align="center" sx={{ color: 'text.secondary', py: 3 }}>No open tasks in queue</TableCell></TableRow>
                  ) : (
                    prioritize?.data?.slice(0, 10).map((task) => (
                      <TableRow key={task.finding_id} hover sx={{ '&:hover': { bgcolor: 'rgba(255,255,255,0.02)' } }}>
                        <TableCell sx={{ maxWidth: 220 }}>
                          <Typography title={task.title} variant="body2" fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{task.title}</Typography>
                          {task.agency_name && (
                            <Typography noWrap variant="caption" color="text.secondary">{task.agency_name}</Typography>
                          )}
                        </TableCell>
                        <TableCell>
                          <Typography variant="body2" fontWeight={800} sx={{ color: task.cvss >= 9 ? 'var(--danger)' : task.cvss >= 7 ? 'var(--warn)' : 'var(--ok)' }}>
                            {task.cvss}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                            <Typography variant="body2">{task.days_open}d</Typography>
                            {task.sla_status === 'BREACHED' && (
                              <Chip size="small" label="SLA" sx={{ height: 16, fontSize: '0.8125rem', bgcolor: 'rgba(255,23,68,0.2)', color: 'var(--danger)', fontWeight: 800 }} />
                            )}
                          </Box>
                        </TableCell>
                        <TableCell>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                            <Box sx={{ width: '100%', height: 6, bgcolor: 'rgba(255,255,255,0.1)', borderRadius: 3, overflow: 'hidden' }}>
                              <Box
                                sx={{
                                  width: `${Math.min(task.priority_score, 100)}%`,
                                  height: '100%',
                                  bgcolor: task.priority_score > 70 ? 'var(--danger)' : task.priority_score > 40 ? 'var(--warn)' : 'var(--ok)',
                                  borderRadius: 3
                                }}
                              />
                            </Box>
                            <Typography variant="caption" fontWeight={800} sx={{ color: task.priority_score > 70 ? 'var(--danger)' : task.priority_score > 40 ? 'var(--warn)' : 'var(--ok)' }}>
                              {task.priority_score}
                            </Typography>
                          </Box>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          </Box>
          <Box sx={{ pt: 1, borderTop: '1px solid var(--line)', display: 'flex', flexWrap: 'wrap', gap: 1, justifyContent: 'space-between', alignItems: 'center' }}>
            <Typography variant="caption" color="text.secondary">
              Showing {Math.min(10, prioritize?.data?.length ?? 0)} of {prioritize?.total ?? prioritize?.data?.length ?? 0} tasks
            </Typography>
            <Button
              size="small"
              onClick={() => setCurrentTab(1)}
              sx={{ color: 'var(--action)', fontSize: '0.8125rem', fontWeight: 700, textTransform: 'none' }}
            >
              Adjust weights
            </Button>
          </Box>
        </ChartCard>
      );
    case 'anomalies':
      return (
        <ChartCard
          title="Flagged reports"
          icon={<ErrorOutline />}
          delay={400}
          onExpand={() => setExpandedWidget('anomalies')}
          action={
            <Button
              size="small"
              variant="outlined"
              onClick={() => setCurrentTab(2)}
              endIcon={<ArrowForward sx={{ fontSize: 13 }} />}
              sx={{
                borderColor: 'rgba(255, 23, 68, 0.35)',
                bgcolor: 'rgba(255, 23, 68, 0.08)',
                color: 'var(--danger)',
                fontWeight: 600,
                fontSize: '0.8125rem',
                py: 0.3,
                px: 1.2,
                borderRadius: 1.5,
                whiteSpace: 'nowrap',
                '&:hover': { bgcolor: 'rgba(255, 23, 68, 0.16)', borderColor: '#FF1744' }
              }}
            >
              View all
            </Button>
          }
        >
          {anomalies?.status === 'insufficient_data' ? (
            <Alert severity="info">{anomalies.message}</Alert>
          ) : (
            <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
              <Box sx={{ flex: 1, overflowY: 'auto', mb: 1 }}>
                <TableContainer>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell sx={{ color: 'text.secondary', fontWeight: 800 }}>Audit report</TableCell>
                        <TableCell sx={{ color: 'text.secondary', fontWeight: 800 }}>Agency</TableCell>
                        <TableCell sx={{ color: 'text.secondary', fontWeight: 800 }}>Status</TableCell>
                        <TableCell sx={{ color: 'text.secondary', fontWeight: 800 }}>Score</TableCell>
                        <TableCell sx={{ color: 'text.secondary', fontWeight: 800 }}>Main contributing factor</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(!anomalies?.data || anomalies.data.length === 0) ? (
                        <TableRow><TableCell colSpan={5} align="center" sx={{ color: 'text.secondary', py: 3 }}>No report evaluations are available.</TableCell></TableRow>
                      ) : (
                        anomalies.data.slice(0, 10).map((report) => (
                        <TableRow key={report.report_id} hover sx={{ '&:hover': { bgcolor: 'rgba(255,255,255,0.02)' } }}>
                          <TableCell sx={{ maxWidth: 200 }}>
                            <Typography noWrap variant="body2" fontWeight={600} color="text.primary" title={report.report_title}>
                              {report.report_title}
                            </Typography>
                            <Typography variant="caption" color="text.secondary">
                              {report.total_findings} findings &bull; Mean {report.avg_cvss.toFixed(1)}
                            </Typography>
                          </TableCell>
                          <TableCell sx={{ maxWidth: 150 }}>
                            <Typography noWrap variant="body2" color="text.primary">
                              {report.agency_name}
                            </Typography>
                            {report.cert_in_empanelled && (
                              <Chip size="small" label="CERT-In" sx={{ height: 16, fontSize: '0.8125rem', bgcolor: 'rgba(0,212,255,0.15)', color: 'var(--action)', mt: 0.3 }} />
                            )}
                          </TableCell>
                          <TableCell>
                            {report.is_anomaly ? (
                              <Chip size="small" label="Outlier" color="error" sx={{ height: 20, fontSize: '0.8125rem', fontWeight: 800 }} />
                            ) : (
                              <Chip size="small" label="Normal" color="success" sx={{ height: 20, fontSize: '0.8125rem', fontWeight: 800 }} />
                            )}
                          </TableCell>
                          <TableCell>
                            <Typography variant="body2" fontWeight={800} sx={{ color: report.is_anomaly ? 'var(--danger)' : 'var(--ok)' }}>
                              {report.anomaly_score.toFixed(2)}
                            </Typography>
                          </TableCell>
                          <TableCell sx={{ maxWidth: 180 }}>
                            <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }} title={report.primary_drivers?.[0]}>
                              {report.primary_drivers?.[0] || (report.is_anomaly ? 'Multivariate deviation' : 'Within the expected range')}
                            </Typography>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </Box>
              <Box sx={{ pt: 1, borderTop: '1px solid var(--line)', display: 'flex', flexWrap: 'wrap', gap: 1, justifyContent: 'space-between', alignItems: 'center' }}>
                <Typography variant="caption" color="text.secondary">
                  {evaluated && flagged != null ? flagged + ' flagged out of ' + evaluated + ' reports' : 'No evaluation summary available'}
                </Typography>
                <Button
                  size="small"
                  onClick={() => setCurrentTab(2)}
                  sx={{ color: 'var(--danger)', fontSize: '0.8125rem', fontWeight: 700, textTransform: 'none' }}
                >
                  View details
                </Button>
              </Box>
            </Box>
          )}
        </ChartCard>
      );

      default: return null;
    }
  };

  return (
    <Box>
      <Box className="page-head">
        <div>
          <h1>Risk analysis</h1>
          <p>Check priority findings and flagged reports against the original evidence.</p>
        </div>
      </Box>

      {error && <Alert severity="error" sx={{ mb: 3 }}>{error}</Alert>}

      <Tabs className="risk-navigation" aria-label="Risk analysis tools" value={currentTab}
        onChange={(_, value) => setCurrentTab(value)} variant="scrollable" scrollButtons="auto">
        {['Summary', 'Priority queue', 'Flagged reports', 'Finding clusters', 'Report clusters', 'Run history'].map((label, i) => (
          <Tab key={label} label={label} id={'risk-tab-' + i} aria-controls="risk-panel" />
        ))}
      </Tabs>
      <div key={currentTab} className="risk-panel" id="risk-panel" role="tabpanel" aria-labelledby={'risk-tab-' + currentTab}>
      {currentTab === 0 && (
        <>
          <section className="analysis-summary risk-summary" aria-label="Risk summary">
            {[
              ['Highest priority score', topTask?.priority_score ?? '—',
                topTask ? (topTask.sla_status === 'BREACHED' ? 'SLA overdue' : 'Highest ranked finding') : 'No ranked finding', 'View queue', 1],
              ['Urgent findings', prioritize?.summary?.p1_count ?? '—', 'Priority 1 (P1)', 'Review priorities', 1],
              ['Overdue findings', prioritize?.summary?.sla_breached_count ?? '—', 'Past the SLA deadline', 'View priorities', 1],
              ['Flagged reports', flagged ?? '—',
                evaluated ? 'Of ' + evaluated + ' reports evaluated' : 'No evaluation available', 'Review flags', 2],
            ].map(([label, value, note, action, tab]) => (
              <button type="button" key={label} className="analysis-stat" onClick={() => setCurrentTab(tab)}>
                <span>{label}</span>
                <strong>{value}</strong>
                <small>{note}</small>
                <span className="stat-link">{action}<ArrowForward fontSize="small" /></span>
              </button>
            ))}
          </section>

          {/* Draggable Widgets */}
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={widgets} strategy={rectSortingStrategy}>
              <Grid className="risk-tables" container spacing={2.5}>
                {widgets.map(key => (
                  <SortableWidget key={key} id={key} md={widgetWidths[key]}>
                    {renderWidget(key)}
                  </SortableWidget>
                ))}
              </Grid>
            </SortableContext>
          </DndContext>

          {/* Expand Dialog */}
          <Dialog
            open={Boolean(expandedWidget)}
            onClose={() => setExpandedWidget(null)}
            maxWidth="lg"
            fullWidth
            PaperProps={{
              sx: {
                bgcolor: isLight ? '#FFFFFF' : '#0B1120',
                border: isLight ? '1px solid rgba(15, 23, 42, 0.1)' : '1px solid rgba(255,255,255,0.1)',
                backgroundImage: 'none',
                height: '80vh',
                display: 'flex',
                flexDirection: 'column'
              }
            }}
          >
            <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: isLight ? '1px solid rgba(15, 23, 42, 0.08)' : '1px solid rgba(255,255,255,0.05)', p: 2 }}>
              <Typography variant="h6" fontWeight={700} component="span">
                {expandedWidget === 'prioritize' ? 'Priority queue' : 'Flagged reports'}
              </Typography>
              <IconButton aria-label="Close expanded view" onClick={() => setExpandedWidget(null)} sx={{ color: 'text.secondary' }}>
                <Close />
              </IconButton>
            </DialogTitle>
            <DialogContent sx={{ p: { xs: 1, sm: 3 }, flex: 1, minHeight: 0, '& th': { whiteSpace: 'nowrap' }, '& td': { overflowWrap: 'anywhere' }, '& table': { minWidth: 750 } }}>
              {expandedWidget === 'prioritize' && (
                <TableContainer sx={{ height: '100%' }}>
                  <Table>
                    <TableHead>
                      <TableRow>
                        <TableCell>Vulnerability</TableCell>
                        <TableCell>Agency</TableCell>
                        <TableCell>CVSS</TableCell>
                        <TableCell>Days open</TableCell>
                        <TableCell>Priority score</TableCell>
                        <TableCell>SLA Status</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(!prioritize?.data || prioritize.data.length === 0) ? (
                        <TableRow><TableCell colSpan={6} align="center" sx={{ color: 'text.secondary', py: 4 }}>No prioritized tasks found</TableCell></TableRow>
                      ) : (
                        prioritize.data.map((task) => (
                          <TableRow key={task.finding_id}>
                            <TableCell>{task.title}</TableCell>
                            <TableCell>{task.agency_name || 'Unassigned'}</TableCell>
                            <TableCell>{task.cvss}</TableCell>
                            <TableCell>{task.days_open}</TableCell>
                            <TableCell>{task.priority_score}</TableCell>
                            <TableCell>{task.sla_status || 'COMPLIANT'}</TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
              {expandedWidget === 'anomalies' && (
                <TableContainer sx={{ height: '100%' }}>
                  <Table>
                    <TableHead>
                      <TableRow>
                        <TableCell>Audit Report Document</TableCell>
                        <TableCell>Auditing Agency</TableCell>
                        <TableCell>Status</TableCell>
                        <TableCell>Score</TableCell>
                        <TableCell>Total Findings</TableCell>
                        <TableCell>Mean CVSS</TableCell>
                        <TableCell>Primary Driver</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(!anomalies?.data || anomalies.data.length === 0) ? (
                        <TableRow><TableCell colSpan={7} align="center" sx={{ color: 'text.secondary', py: 4 }}>No reports found</TableCell></TableRow>
                      ) : (
                        anomalies.data.map((report) => (
                          <TableRow key={report.report_id}>
                            <TableCell>{report.report_title}</TableCell>
                            <TableCell>{report.agency_name} {report.cert_in_empanelled ? '(CERT-In)' : ''}</TableCell>
                            <TableCell>{report.is_anomaly ? 'Outlier' : 'Normal'}</TableCell>
                            <TableCell>{report.anomaly_score.toFixed(2)}</TableCell>
                            <TableCell>{report.total_findings}</TableCell>
                            <TableCell>{report.avg_cvss.toFixed(2)}</TableCell>
                            <TableCell>{report.primary_drivers?.[0] || 'Conforms to baseline'}</TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
            </DialogContent>
          </Dialog>
        </>
      )}

      {/* ═══════ TAB 1: DEDICATED TOPSIS PRIORITIZATION MODULE ═══════ */}
      {currentTab === 1 && (
        <VulnerabilityPrioritizationModule />
      )}

      {/* ═══════ TAB 2: DEDICATED ISOLATION FOREST ANOMALY MODULE ═══════ */}
      {currentTab === 2 && (
        <ReportAnomalyDetectionModule />
      )}

      {/* ═══════ TAB 3: VULNERABILITY CLUSTERING ═══════ */}
      {currentTab === 3 && (
        <VulnerabilityClusteringModule />
      )}

      {/* ═══════ TAB 4: REPORT CLUSTERING ═══════ */}
      {currentTab === 4 && (
        <ReportClusteringModule />
      )}

      {/* ═══════ TAB 5: CLUSTERING HISTORY ═══════ */}
      {currentTab === 5 && (
        <ClusteringHistoryModule onSelectRun={(run) => {
          if (run.clustering_type === 'VULNERABILITY') setCurrentTab(3);
          else setCurrentTab(4);
        }} />
      )}
      </div>
    </Box>
  );
}
