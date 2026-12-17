import React, { useState, useCallback, useEffect } from 'react';
import { useDropzone } from 'react-dropzone';
import {
  Box, Card, CardContent, Typography, LinearProgress, Alert, Chip, Paper, Button, Dialog, DialogTitle, DialogContent, DialogContentText, TextField, DialogActions, FormControl, InputLabel, Select, MenuItem, Tabs, Tab, RadioGroup, FormControlLabel, Radio, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, CircularProgress, Backdrop, useTheme
} from '@mui/material';
import {
  CloudUpload, CheckCircle, Error as ErrorIcon, Description, Lock as LockIcon, PlayArrow, Folder, TableChart, Autorenew, Pending, Cancel, Download, FolderZip
} from '@mui/icons-material';
import { useSnackbar } from 'notistack';
import api from '../api/axios';
import * as XLSX from 'xlsx';
import { useBulkUpload } from '../contexts/BulkUploadContext';
import BatchHistoryPanel from '../components/BatchHistoryPanel';

function UploadReportPage() {
  const theme = useTheme();
  const isLight = theme.palette.mode === 'light';
  // Cache buster: v4-folder-loading
  const { enqueueSnackbar } = useSnackbar();
  
  // Shared state
  const [tabValue, setTabValue] = useState(0);
  const [agencies, setAgencies] = useState([]);
  const [selectedAgency, setSelectedAgency] = useState('');

  // Single Upload state
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [passwordRequired, setPasswordRequired] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [pendingFile, setPendingFile] = useState(null);
  const [pipelineLog, setPipelineLog] = useState('');

  // Bulk Upload state
  const [excelFile, setExcelFile] = useState(null);
  const [pdfFiles, setPdfFiles] = useState([]);
  const [zipFile, setZipFile] = useState(null);
  const [batchMode, setBatchMode] = useState('batch4');
  
  // Use global context for bulk tracking
  const {
      bulkFilesData, setBulkFilesData, bulkProgress, bulkTotal, bulkRunning, bulkFinished, setBulkFinished,
      bulkStartTime, bulkEndTime, bulkPaused, etaSeconds,
      startBulkUpload, pauseBulkUpload, resumeBulkUpload, resetBulkState,
      startServerBatch, activeBatchId, activeBatch, pauseBatch, resumeBatch, cancelBatch, retryFailedBatch,
      isStagingBatch, stagingDetails, uploadTransferProgress, uploadTransferStats,
    } = useBulkUpload();
  const [generatingExcel, setGeneratingExcel] = useState(false);
  const [generatedExcelUrl, setGeneratedExcelUrl] = useState(null);
  const [folderLoading, setFolderLoading] = useState(false);
  const [extractedPasswords, setExtractedPasswords] = useState([]);
  const [txtFileNames, setTxtFileNames] = useState([]);
  const [serverPath, setServerPath] = useState('');


  useEffect(() => {
    const fetchAgencies = async () => {
      try {
        const response = await api.get('/api/agencies', { params: { limit: 100 } });
        setAgencies(response.data.agencies || []);
      } catch (err) {
        enqueueSnackbar('Failed to load agencies', { variant: 'error' });
      }
    };
    fetchAgencies();
  }, [enqueueSnackbar]);

  // SINGLE UPLOAD (Keep existing logic unchanged...)
  const onDrop = useCallback(
    async (acceptedFiles) => {
      if (acceptedFiles.length === 0) return;
      const file = acceptedFiles[0];
      setError(''); setResult(null); setUploading(true); setProgress(0);

      const formData = new FormData();
      formData.append('file', file);
      if (selectedAgency) formData.append('agency_id', selectedAgency);

      try {
        let reportId = null;
        try {
          const response = await api.post('/api/reports/upload', formData, {
            headers: { 'Content-Type': 'multipart/form-data' },
            onUploadProgress: (e) => setProgress(Math.round((e.loaded * 100) / (e.total || 1))),
          });
          reportId = response.data.report_id;
          setResult(response.data); // Optimistically set result
          enqueueSnackbar('File uploaded successfully! Running AI pipeline...', { variant: 'info' });
          setPipelineLog('Starting AI pipeline...');
          
          const token = localStorage.getItem('access_token');
          const streamRes = await fetch(`${api.defaults.baseURL || ''}/api/reports/${reportId}/run-pipeline`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}` }
          });
          if (!streamRes.ok) {
            const errText = await streamRes.text();
            throw new Error(`Pipeline error: ${streamRes.status} - ${errText}`);
          }
          const reader = streamRes.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n\n');
            buffer = lines.pop();
            for (const line of lines) {
                if (line.startsWith('data: ')) {
                    try {
                        const event = JSON.parse(line.substring(6));
                        if (event.type === 'log') {
                            setPipelineLog(event.message);
                        } else if (event.type === 'error') {
                            throw new Error(event.message);
                        }
                    } catch (e) {}
                }
            }
          }
          setPipelineLog('');
          enqueueSnackbar('AI Pipeline completed successfully!', { variant: 'success' });
        } catch (err) {
          let msg = 'Operation failed';
          if (err.response) {
            if (err.response.data && typeof err.response.data.detail === 'string') {
              msg = err.response.data.detail;
            } else if (err.response.data && Array.isArray(err.response.data.detail)) {
              msg = err.response.data.detail.map(d => d.msg).join(', ');
            } else if (err.response.status === 413) {
              msg = "File size limit exceeded";
            } else if (err.response.status === 500) {
              msg = "Internal server error on backend";
            } else {
              msg = `Request failed with status code ${err.response.status}`;
            }
          } else {
            msg = err.message || 'Network error';
          }
          if (msg === 'PASSWORD_REQUIRED') {
            throw err; // Let outer catch handle password required
          }
          if (reportId) {
            enqueueSnackbar(`Pipeline failed: ${msg}. Rolling back...`, { variant: 'error' });
            try {
              await api.delete(`/api/reports/${reportId}`);
              setError(`${msg}. File deleted from system.`);
            } catch (rollbackErr) {
              setError(`${msg}. Rollback failed.`);
            }
            setResult(null); // Clear result since it failed
          } else {
            setError(msg);
            enqueueSnackbar(msg, { variant: 'error' });
          }
        }
      } catch (err) {
        let msg = 'Operation failed';
          if (err.response) {
            if (err.response.data && typeof err.response.data.detail === 'string') {
              msg = err.response.data.detail;
            } else if (err.response.data && Array.isArray(err.response.data.detail)) {
              msg = err.response.data.detail.map(d => d.msg).join(', ');
            } else if (err.response.status === 413) {
              msg = "File size limit exceeded";
            } else if (err.response.status === 500) {
              msg = "Internal server error on backend";
            } else {
              msg = `Request failed with status code ${err.response.status}`;
            }
          } else {
            msg = err.message || 'Network error';
          }
        if (msg === 'PASSWORD_REQUIRED') {
          setPasswordRequired(true); setPendingFile(file);
        } else {
          setError(msg || 'Upload failed. Please try again.');
          enqueueSnackbar(msg || 'Upload failed', { variant: 'error' });
        }
      } finally {
        setUploading(false);
        setPipelineLog('');
      }
    }, [enqueueSnackbar, selectedAgency]
  );

  const handlePasswordSubmit = async () => {
    if (!passwordInput || !pendingFile) return;
    setError(''); setUploading(true); setProgress(0);
    const formData = new FormData();
    formData.append('file', pendingFile);
    formData.append('file_password', passwordInput);
    if (selectedAgency) formData.append('agency_id', selectedAgency);

    try {
      let reportId = null;
      try {
        const response = await api.post('/api/reports/upload', formData, {
          headers: { 'Content-Type': 'multipart/form-data' },
          onUploadProgress: (e) => setProgress(Math.round((e.loaded * 100) / (e.total || 1))),
        });
        reportId = response.data.report_id;
        setResult(response.data);
        enqueueSnackbar('File unlocked and uploaded successfully! Running AI pipeline...', { variant: 'info' });
        setPasswordRequired(false); setPasswordInput(''); setPendingFile(null);
        setPipelineLog('Starting AI pipeline...');
        
        const token = localStorage.getItem('access_token');
        const streamRes = await fetch(`${api.defaults.baseURL || ''}/api/reports/${reportId}/run-pipeline`, {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!streamRes.ok) {
          const errText = await streamRes.text();
          throw new Error(`Pipeline error: ${streamRes.status} - ${errText}`);
        }
        const reader = streamRes.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n\n');
          buffer = lines.pop();
          for (const line of lines) {
              if (line.startsWith('data: ')) {
                  try {
                      const event = JSON.parse(line.substring(6));
                      if (event.type === 'log') {
                          setPipelineLog(event.message);
                      } else if (event.type === 'error') {
                          throw new Error(event.message);
                      }
                  } catch (e) {}
              }
          }
        }
        setPipelineLog('');
        enqueueSnackbar('AI Pipeline completed successfully!', { variant: 'success' });
      } catch (err) {
        let msg = 'Operation failed';
          if (err.response) {
            if (err.response.data && typeof err.response.data.detail === 'string') {
              msg = err.response.data.detail;
            } else if (err.response.data && Array.isArray(err.response.data.detail)) {
              msg = err.response.data.detail.map(d => d.msg).join(', ');
            } else if (err.response.status === 413) {
              msg = "File size limit exceeded";
            } else if (err.response.status === 500) {
              msg = "Internal server error on backend";
            } else {
              msg = `Request failed with status code ${err.response.status}`;
            }
          } else {
            msg = err.message || 'Network error';
          }
        if (msg === 'INVALID_PASSWORD') {
          throw err;
        }
        if (reportId) {
          enqueueSnackbar(`Pipeline failed: ${msg}. Rolling back...`, { variant: 'error' });
          try {
            await api.delete(`/api/reports/${reportId}`);
            setError(`${msg}. File deleted from system.`);
          } catch (rollbackErr) {
            setError(`${msg}. Rollback failed.`);
          }
          setResult(null);
        } else {
          setError(msg);
          enqueueSnackbar(msg, { variant: 'error' });
          setPasswordRequired(false); setPasswordInput(''); setPendingFile(null);
        }
      }
    } catch (err) {
      let msg = 'Operation failed';
          if (err.response) {
            if (err.response.data && typeof err.response.data.detail === 'string') {
              msg = err.response.data.detail;
            } else if (err.response.data && Array.isArray(err.response.data.detail)) {
              msg = err.response.data.detail.map(d => d.msg).join(', ');
            } else if (err.response.status === 413) {
              msg = "File size limit exceeded";
            } else if (err.response.status === 500) {
              msg = "Internal server error on backend";
            } else {
              msg = `Request failed with status code ${err.response.status}`;
            }
          } else {
            msg = err.message || 'Network error';
          }
      if (msg === 'INVALID_PASSWORD') {
        setError('Incorrect password. Please try again.');
      } else {
        setError(msg || 'Upload failed. Please try again.');
        setPasswordRequired(false); setPasswordInput(''); setPendingFile(null);
      }
    } finally {
      setUploading(false);
      setPipelineLog('');
    }
  };

  const handlePasswordCancel = () => {
    setPasswordRequired(false); setPasswordInput(''); setPendingFile(null);
    setError('Upload cancelled due to missing password.');
  };

  const { getRootProps, getInputProps, isDragActive, isDragReject } = useDropzone({
    onDrop, accept: { 'application/pdf': ['.pdf'], 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'] },
    maxFiles: 1, maxSize: 500 * 1024 * 1024, disabled: uploading,
  });

  const handleReset = () => { setResult(null); setError(''); setProgress(0); };

  const checkIsProtected = async (file) => {
    try {
      const lowerName = file.name.toLowerCase();
      if (lowerName.endsWith('.pdf')) {
        let buffer = await file.slice(0, 1024 * 10).arrayBuffer();
        let text = new TextDecoder('utf-8').decode(buffer);
        if (text.includes('/Encrypt')) return true;
        
        const endStart = Math.max(0, file.size - 1024 * 10);
        buffer = await file.slice(endStart, file.size).arrayBuffer();
        text = new TextDecoder('utf-8').decode(buffer);
        return text.includes('/Encrypt');
      } else if (lowerName.endsWith('.docx') || lowerName.endsWith('.doc')) {
        const buffer = await file.slice(0, 8).arrayBuffer();
        const bytes = new Uint8Array(buffer);
        const signature = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
        if (bytes.length >= 8 && signature.every((val, i) => val === bytes[i])) {
          return true;
        }
      }
    } catch (e) {
      console.error("Failed to check file protection", e);
    }
    return false;
  };

  const processSelectedFiles = async (filesArrayRaw) => {
    setFolderLoading(true);
    // Yield to let UI update
    await new Promise(r => setTimeout(r, 150));

    // Check if user uploaded / dropped a ZIP archive
    const zip = filesArrayRaw.find(f => f.name.toLowerCase().endsWith('.zip'));
    if (zip) {
      setZipFile(zip);
      setPdfFiles([]);
      setBulkFilesData([]);
      setExtractedPasswords([]);
      setTxtFileNames([]);
      setFolderLoading(false);
      enqueueSnackbar(`ZIP archive "${zip.name}" ready for upload!`, { variant: 'info' });
      return;
    }

    setZipFile(null);
    const pdfDocFiles = [];
    const txtFiles = [];

    for (const f of filesArrayRaw) {
      const lowerName = f.name.toLowerCase();
      if (lowerName.endsWith('.pdf') || lowerName.endsWith('.docx') || lowerName.endsWith('.doc')) {
        pdfDocFiles.push(f);
      } else if (lowerName.endsWith('.txt')) {
        txtFiles.push(f);
      }
    }

    setTxtFileNames(txtFiles.map(f => f.name));
    setPdfFiles(pdfDocFiles);

    const initialData = await Promise.all(pdfDocFiles.map(async (f, i) => {
      const cleanName = (f.path || f.webkitRelativePath || f.name).split('/').pop().split('\\').pop();
      const isProtected = await checkIsProtected(f);
      return {
        id: i,
        file: f,
        name: cleanName,
        status: 'Pending',
        details: '-',
        protected: isProtected ? 'Yes' : 'No'
      };
    }));

    setBulkFilesData(initialData);

    // Read passwords from txt files
    const newPasswords = new Set();
    for (const txtFile of txtFiles) {
      try {
        const text = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = (e) => resolve(e.target.result);
          reader.onerror = (e) => reject(e);
          reader.readAsText(txtFile);
        });
        const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l);
        lines.forEach(l => newPasswords.add(l));
      } catch (err) {
        console.error("Failed to read txt file", err);
      }
    }
    
    setExtractedPasswords(Array.from(newPasswords));
    setBulkFinished(false);
    setFolderLoading(false);
  };

  const onBulkDrop = useCallback((acceptedFiles) => {
    if (acceptedFiles && acceptedFiles.length > 0) {
      processSelectedFiles(acceptedFiles);
    }
  }, [setBulkFilesData, setBulkFinished]);

  const { getRootProps: getBulkRootProps, getInputProps: getBulkInputProps, isDragActive: isBulkDragActive } = useDropzone({
    onDrop: onBulkDrop,
    disabled: bulkRunning || folderLoading,
  });

  const handleFolderSelect = (e) => {
    if (e.target.files && e.target.files.length > 0) {
      const rawFiles = Array.from(e.target.files);
      const targetInput = e.target;
      processSelectedFiles(rawFiles).finally(() => {
        targetInput.value = null;
      });
    } else {
      setFolderLoading(false);
      if (e.target) e.target.value = null;
    }
  };

  const handleGenerateMapping = async (e) => {
    if (!e.target.files || e.target.files.length === 0) return;
    setGeneratingExcel(true);
    
    try {
      const files = Array.from(e.target.files);
      
      // Group files by their directory
      const directories = {};
      files.forEach(f => {
        const pathParts = (f.webkitRelativePath || f.name).split('/');
        pathParts.pop(); // remove filename
        const dirPath = pathParts.join('/');
        if (!directories[dirPath]) directories[dirPath] = [];
        directories[dirPath].push(f);
      });

      const mappingData = [];

      for (const dir in directories) {
        const dirFiles = directories[dir];
        const txtFiles = dirFiles.filter(f => f.name.toLowerCase().endsWith('.txt'));
        const reportFiles = dirFiles.filter(f => f.name.toLowerCase().endsWith('.pdf') || f.name.toLowerCase().endsWith('.docx'));

        if (txtFiles.length > 0 && reportFiles.length > 0) {
          // Read the first txt file as password
          const txtFile = txtFiles[0];
          const text = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = (e) => resolve(e.target.result);
            reader.onerror = (e) => reject(e);
            reader.readAsText(txtFile);
          });
          
          const password = text.trim();
          
          if (password) {
            reportFiles.forEach(rf => {
               mappingData.push({
                 "File Name": rf.name.substring(0, rf.name.lastIndexOf('.')) || rf.name,
                 "Password": password
               });
            });
          }
        }
      }

      if (mappingData.length === 0) {
        enqueueSnackbar('No valid password text files found in the folder structure.', { variant: 'warning' });
        setGeneratingExcel(false);
        return;
      }

      // Sanitize cells against spreadsheet formula injection
      const sanitizeCell = (val) => {
        const s = String(val ?? '');
        return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      };
      const safeMappingData = mappingData.map((row) => {
        const clean = {};
        for (const [k, v] of Object.entries(row)) {
          if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
          clean[k] = sanitizeCell(v);
        }
        return clean;
      });

      // Create Excel
      const worksheet = XLSX.utils.json_to_sheet(safeMappingData);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, "Mapping");
      
      // Generate binary string
      const excelBuffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
      const blob = new Blob([excelBuffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      
      // Create download URL
      const url = URL.createObjectURL(blob);
      setGeneratedExcelUrl(url);
      
      // Auto-set as excel file
      const generatedFile = new File([blob], 'generated_mapping.xlsx', { type: blob.type });
      setExcelFile(generatedFile);
      
      enqueueSnackbar(`Generated mapping for ${mappingData.length} files successfully!`, { variant: 'success' });
    } catch (error) {
      console.error('Error generating mapping:', error);
      enqueueSnackbar('Failed to generate Excel mapping', { variant: 'error' });
    } finally {
      setGeneratingExcel(false);
      // Clear input so it can be clicked again
      e.target.value = null;
    }
  };
  const handleServerPathSubmit = async () => {
    if (!serverPath) return;
    setFolderLoading(true);
    try {
      const res = await api.post('/api/reports/list-local-folder', { folder_path: serverPath });
      const files = res.data.files || [];
      if (files.length === 0) {
        enqueueSnackbar('No valid files found in that folder', { variant: 'warning' });
        setFolderLoading(false);
        return;
      }
      
      const syntheticFiles = files.map(path => {
         const name = path.split('/').pop().split('\\').pop();
         return {
            name: name,
            path: path,
            isLocal: true,
         };
      });
      
      const pdfDocFiles = syntheticFiles.filter(f => f.name.toLowerCase().endsWith('.pdf') || f.name.toLowerCase().endsWith('.docx') || f.name.toLowerCase().endsWith('.doc'));
      
      setPdfFiles(pdfDocFiles);

      const initialData = pdfDocFiles.map((f, i) => ({
        id: i,
        file: f,
        name: f.name,
        status: 'Pending',
        details: '-',
        protected: 'Unknown'
      }));

      setBulkFilesData(initialData);
      setBulkFinished(false);
      enqueueSnackbar(`Found ${pdfDocFiles.length} files on server.`, { variant: 'success' });
      
    } catch (err) {
       enqueueSnackbar(err.response?.data?.detail || 'Failed to list server folder', { variant: 'error' });
    } finally {
       setFolderLoading(false);
    }
  };

  const handleBulkLaunch = async () => {
    if (pdfFiles.length === 0 && !serverPath && !zipFile) {
      enqueueSnackbar('Please select a folder, ZIP archive, or specify a server path first', {variant: 'warning'});
      return;
    }

    let passwordMap = Object.create(null);
    if (excelFile) {
      try {
        if (excelFile.size > 10 * 1024 * 1024) {
          throw new Error('Excel mapping file exceeds 10MB limit');
        }
        const data = await excelFile.arrayBuffer();
        const workbook = XLSX.read(data);
        const sheetName = workbook.SheetNames[0];
        const sheet = workbook.Sheets[sheetName];
        const rows = XLSX.utils.sheet_to_json(sheet);
        
        rows.forEach(row => {
          const keys = Object.keys(row).filter(
            (k) => k !== '__proto__' && k !== 'constructor' && k !== 'prototype'
          );
          const auditKey = keys.find(k => {
            const low = k.toLowerCase();
            return low.includes('audit') || low.includes('no') || low.includes('id') || low.includes('unique') || low.includes('file');
          });
          const passKey = keys.find(k => {
            const low = k.toLowerCase();
            return low.includes('pass') || low.includes('pwd');
          });
          
          if (auditKey && row[auditKey]) {
            const mapKey = String(row[auditKey]).toLowerCase();
            if (mapKey !== '__proto__' && mapKey !== 'constructor' && mapKey !== 'prototype') {
              passwordMap[mapKey] = passKey ? String(row[passKey] ?? '') : '';
            }
          }
        });
      } catch (err) {
        enqueueSnackbar('Failed to parse Excel file', {variant: 'error'});
        return;
      }
    }

    const concurrency = batchMode === 'batch32' ? 32 : (batchMode === 'batch16' ? 16 : (batchMode === 'batch8' ? 8 : (batchMode === 'batch4' ? 4 : (batchMode === 'batch2' ? 2 : 1))));
    
    const isServerFolder = Boolean(serverPath && (pdfFiles.length === 0 || pdfFiles[0]?.isLocal));

    try {
      if (zipFile) {
        await startServerBatch({
          zipFile,
          agencyId: selectedAgency,
          concurrency,
          passwordMap,
          bulkPasswords: extractedPasswords,
          name: `ZIP Batch (${zipFile.name})`,
        });
        setZipFile(null);
        setTabValue(2); // Auto switch to Batch History & Monitor tab
        return;
      }

      if (isServerFolder) {
        const folderName = serverPath.split('/').pop().split('\\').pop() || serverPath;
        await startServerBatch({
          serverPath: serverPath,
          agencyId: selectedAgency,
          concurrency,
          passwordMap,
          bulkPasswords: extractedPasswords,
          name: `Server Folder (${folderName})`,
        });
      } else {
        // Pre-flight: Decrypt any password-protected files in the frontend before staging to server
        let filesToUpload = pdfFiles;
        const hasProtected = bulkFilesData.some(d => d.protected === 'Yes');
        if (hasProtected) {
          enqueueSnackbar('Unlocking password-protected files before server staging...', { variant: 'info' });
          const unlockedList = [];
          for (const fileObj of pdfFiles) {
            const itemData = bulkFilesData.find(d => d.name === fileObj.name);
            if (itemData?.protected === 'Yes') {
              const baseName = fileObj.name.substring(0, fileObj.name.lastIndexOf('.')).toLowerCase();
              const specificPwd = passwordMap[baseName] || passwordMap[fileObj.name.toLowerCase()];

              const formData = new FormData();
              formData.append('file', fileObj);
              if (specificPwd) formData.append('password', specificPwd);
              if (extractedPasswords && extractedPasswords.length > 0) {
                formData.append('bulk_passwords', JSON.stringify(extractedPasswords));
              }

              try {
                const decRes = await api.post('/api/reports/decrypt-file', formData, {
                  responseType: 'blob',
                });
                const decryptedBlob = decRes.data;
                const unlockedFile = new File([decryptedBlob], fileObj.name, { type: fileObj.type || 'application/pdf' });
                unlockedList.push(unlockedFile);
              } catch (decErr) {
                const errDetail = decErr.response?.data?.detail || 'Decryption failed';
                throw new Error(`File '${fileObj.name}' is password-protected and could not be unlocked with available passwords. (${errDetail})`);
              }
            } else {
              unlockedList.push(fileObj);
            }
          }
          filesToUpload = unlockedList;
        }

        await startServerBatch({
          files: filesToUpload,
          agencyId: selectedAgency,
          concurrency,
          passwordMap,
          bulkPasswords: extractedPasswords,
          name: `Upload Batch (${filesToUpload.length} files)`,
        });
      }
      setPdfFiles([]); // Free memory!
      setTabValue(2); // Auto switch to Batch History & Monitor tab
    } catch (err) {
      // Error notification handled in startServerBatch
    }
  };

  const renderStatusChip = (status) => {
    switch (status) {
      case 'Pending': return <Chip size="small" icon={<Pending />} label="Pending" color="default" />;
      case 'Uploading': return <Chip size="small" icon={<Autorenew sx={{ animation: 'spin 2s linear infinite', '@keyframes spin': { '0%': { transform: 'rotate(0deg)' }, '100%': { transform: 'rotate(360deg)' } } }} />} label="Uploading" color="info" />;
      case 'Pipeline': return <Chip size="small" icon={<Autorenew sx={{ animation: 'spin 2s linear infinite', '@keyframes spin': { '0%': { transform: 'rotate(0deg)' }, '100%': { transform: 'rotate(360deg)' } } }} />} label="Pipeline Running" color="primary" />;
      case 'Success': return <Chip size="small" icon={<CheckCircle />} label="Success" color="success" />;
      case 'Failed': return <Chip size="small" icon={<Cancel />} label="Failed" color="error" />;
      default: return <Chip size="small" label={status} />;
    }
  };

  const renderFinalReport = () => {
    if (!bulkFinished) return null;
    
    const successCount = bulkFilesData.filter(f => f.status === 'Success').length;
    const failedCount = bulkFilesData.filter(f => f.status === 'Failed').length;
    const timeTaken = bulkEndTime && bulkStartTime ? ((bulkEndTime - bulkStartTime) / 1000).toFixed(1) : 0;

    return (
      <Paper elevation={0} sx={{ mt: 4, p: 3, borderRadius: 2, background: 'rgba(0, 212, 255, 0.05)', border: '1px solid rgba(0, 212, 255, 0.2)' }}>
        <Typography variant="h6" fontWeight={700} gutterBottom sx={{ color: '#00D4FF', display: 'flex', alignItems: 'center', gap: 1 }}>
          <CheckCircle /> Bulk Processing Report
        </Typography>
        <Box sx={{ display: 'flex', gap: 4, flexWrap: 'wrap', mt: 2 }}>
          <Box>
            <Typography variant="body2" color="text.secondary" fontWeight={600}>Total Files</Typography>
            <Typography variant="h4" fontWeight={700} sx={{ background: '-webkit-linear-gradient(45deg, #00D4FF, #00E676)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>{bulkTotal}</Typography>
          </Box>
          <Box>
            <Typography variant="body2" color="text.secondary" fontWeight={600}>Successful</Typography>
            <Typography variant="h4" fontWeight={700} color="success.main">{successCount}</Typography>
          </Box>
          <Box>
            <Typography variant="body2" color="text.secondary" fontWeight={600}>Failed</Typography>
            <Typography variant="h4" fontWeight={700} color="error.main">{failedCount}</Typography>
          </Box>
          <Box>
            <Typography variant="body2" color="text.secondary" fontWeight={600}>Time Taken</Typography>
            <Typography variant="h4" fontWeight={700}>{timeTaken}s</Typography>
          </Box>
        </Box>
      </Paper>
    );
  };

  return (
    <Box>
      <Typography variant="h4" fontWeight={800} sx={{ mb: 1 }}>
        Upload Reports
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 4 }}>
        Upload single or bulk PDF or DOCX files for processing and validation
      </Typography>

      <Box sx={{ borderBottom: 1, borderColor: 'divider', mb: 4 }}>
        <Tabs value={tabValue} onChange={(e, v) => setTabValue(v)}>
          <Tab label="Single Upload" />
          <Tab label="New Bulk Upload" />
          <Tab
            label={
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <span>Batch History & Monitor</span>
                {bulkRunning && (
                  <Box
                    sx={{
                      width: 8,
                      height: 8,
                      borderRadius: '50%',
                      backgroundColor: '#00E676',
                      boxShadow: '0 0 8px #00E676',
                    }}
                  />
                )}
              </Box>
            }
          />
        </Tabs>
      </Box>

      {/* Common Agency Select */}
      <Box sx={{ mb: 4, maxWidth: 400 }}>
        <FormControl fullWidth variant="outlined">
          <InputLabel id="agency-select-label">Select Agency (Optional)</InputLabel>
          <Select
            labelId="agency-select-label"
            value={selectedAgency}
            onChange={(e) => setSelectedAgency(e.target.value)}
            label="Select Agency (Optional)"
            disabled={uploading || bulkRunning}
          >
            <MenuItem value=""><em>None</em></MenuItem>
            {agencies.map((agency) => (
              <MenuItem key={agency.agency_id} value={agency.agency_id}>
                {agency.agency_name}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
      </Box>

      {/* --- SINGLE UPLOAD TAB --- */}
      {tabValue === 0 && (
        <Card className="fade-in-up">
           {/* Same contents as before... */}
           <CardContent sx={{ p: 4 }}>
            <Paper {...getRootProps()} elevation={0} sx={{
                p: 6, textAlign: 'center', cursor: uploading ? 'not-allowed' : 'pointer',
                borderRadius: 3, border: '2px dashed', borderColor: isDragActive ? '#00D4FF' : isDragReject ? '#FF1744' : 'rgba(255,255,255,0.12)',
                background: isDragActive ? 'rgba(0, 212, 255, 0.05)' : 'rgba(0, 0, 0, 0.15)', transition: 'all 0.3s ease',
                '&:hover': { borderColor: 'rgba(0, 212, 255, 0.4)', background: 'rgba(0, 212, 255, 0.03)' },
              }}>
              <input {...getInputProps()} />
              <CloudUpload sx={{ fontSize: 64, color: isDragActive ? '#00D4FF' : 'text.secondary', mb: 2, filter: isDragActive ? 'drop-shadow(0 0 12px rgba(0,212,255,0.5))' : 'none' }} />
              <Typography variant="h6" fontWeight={600} sx={{ mb: 1 }}>{isDragActive ? 'Drop the file here' : 'Drag & drop a file here, or click to browse'}</Typography>
              <Typography variant="body2" color="text.secondary">Supported formats: PDF, DOCX — Max size: 500MB</Typography>
            </Paper>

            {uploading && (
              <Box sx={{ mt: 3 }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 1 }}>
                  <Typography variant="body2" fontWeight={500}>
                    {progress < 100 ? 'Uploading...' : 'Running in pipeline...'}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {progress < 100 ? `${progress}%` : 'Processing'}
                  </Typography>
                </Box>
                <LinearProgress 
                  variant={progress < 100 ? "determinate" : "indeterminate"} 
                  value={progress < 100 ? progress : undefined} 
                  sx={{ height: 8, borderRadius: 4, backgroundColor: 'rgba(0, 212, 255, 0.1)', '& .MuiLinearProgress-bar': { background: 'linear-gradient(90deg, #00D4FF, #00E676)' } }} 
                />
                {pipelineLog && (
                  <Typography variant="caption" sx={{ display: 'block', mt: 1, color: 'text.secondary', fontStyle: 'italic' }}>
                    {pipelineLog}
                  </Typography>
                )}
              </Box>
            )}

            {error && <Alert severity="error" sx={{ mt: 3, borderRadius: 2 }} icon={<ErrorIcon />}>{error}</Alert>}

            {result && (
              <Box sx={{ mt: 3 }}>
                <Alert severity={result.duplicate_status === 'PARTIAL_DUPLICATE' ? 'warning' : 'success'} sx={{ mb: 3, borderRadius: 2 }} icon={result.duplicate_status === 'PARTIAL_DUPLICATE' ? <ErrorIcon /> : <CheckCircle />}>
                  {result.message}
                </Alert>
                <Paper elevation={0} sx={{ p: 3, borderRadius: 2, background: 'rgba(0, 230, 118, 0.05)', border: '1px solid rgba(0, 230, 118, 0.15)' }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mb: 2 }}>
                    <Description sx={{ color: '#00E676', fontSize: 32 }} />
                    <Box>
                      <Typography variant="body1" fontWeight={600}>{result.original_filename}</Typography>
                      <Typography variant="caption" color="text.secondary">{(result.file_size / 1024).toFixed(1)} KB</Typography>
                    </Box>
                  </Box>
                  <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                    <Chip label={`Status: ${result.upload_status}`} color="success" size="small" sx={{ fontWeight: 600 }} />
                    <Chip label={`Validation: ${result.validation_status}`} color="success" size="small" sx={{ fontWeight: 600 }} />
                  </Box>
                </Paper>
                <Button variant="outlined" onClick={handleReset} sx={{ mt: 2 }}>Upload Another File</Button>
              </Box>
            )}
          </CardContent>
        </Card>
      )}

      {/* --- BULK UPLOAD TAB --- */}
      {tabValue === 1 && (
        <Card className="fade-in-up">
          <CardContent sx={{ p: 4 }}>
            {activeBatchId && bulkRunning && (
              <Alert
                severity="info"
                action={
                  <Button color="inherit" size="small" onClick={() => setTabValue(2)}>
                    View Live Monitor
                  </Button>
                }
                sx={{ mb: 3, borderRadius: 2 }}
              >
                An active server batch "{activeBatch?.name || activeBatchId}" is currently running in the background.
              </Alert>
            )}
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              
              <Box>
                <Typography variant="subtitle1" fontWeight={600} gutterBottom>
                  1. Excel Mapping (Optional)
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                  Upload an Excel file containing audit numbers and passwords.
                </Typography>
                
                <Box sx={{ display: 'flex', gap: 2, alignItems: 'center', flexWrap: 'wrap' }}>
                  <Button variant="outlined" component="label" startIcon={<TableChart />}>
                    {excelFile ? excelFile.name : 'Select Excel File'}
                    <input type="file" accept=".xlsx, .xls, .csv" hidden onChange={(e) => setExcelFile(e.target.files[0])} disabled={bulkRunning} />
                  </Button>
                  <Typography variant="body2" color="text.secondary">OR</Typography>
                  <Button variant="contained" component="label" color="secondary" startIcon={generatingExcel ? <Autorenew sx={{ animation: 'spin 2s linear infinite', '@keyframes spin': { '0%': { transform: 'rotate(0deg)' }, '100%': { transform: 'rotate(360deg)' } } }} /> : <Autorenew />} disabled={bulkRunning || generatingExcel}>
                    {generatingExcel ? 'Generating...' : 'Auto-Generate from Folder'}
                    <input type="file" webkitdirectory="true" directory="true" multiple hidden onChange={handleGenerateMapping} disabled={bulkRunning || generatingExcel} />
                  </Button>
                  {generatedExcelUrl && (
                    <Button variant="text" color="info" startIcon={<Download />} component="a" href={generatedExcelUrl} download="mapping.xlsx">
                      Download Generated Excel
                    </Button>
                  )}
                </Box>

              </Box>

              <Box>
                <Typography variant="subtitle1" fontWeight={600} gutterBottom>
                  2. Select Report Folder or Files
                </Typography>
                
                {/* NEW SERVER PATH SECTION */}
                <Box sx={{ mb: 4, p: 3, border: '1px solid rgba(0,212,255,0.3)', borderRadius: 2, background: 'rgba(0, 212, 255, 0.05)' }}>
                  <Typography variant="subtitle2" fontWeight={600} gutterBottom sx={{ color: '#00D4FF' }}>
                    Process Files Already on Server
                  </Typography>
                  <Box sx={{ display: 'flex', gap: 2, alignItems: 'flex-start' }}>
                    <TextField 
                      fullWidth 
                      label="Absolute Server Path (e.g. /home/aicloud/data)" 
                      variant="outlined" 
                      value={serverPath} 
                      onChange={(e) => setServerPath(e.target.value)} 
                      disabled={bulkRunning || folderLoading} 
                      size="small"
                    />
                    <Button variant="contained" onClick={handleServerPathSubmit} disabled={bulkRunning || folderLoading || !serverPath}>
                      Load Path
                    </Button>
                  </Box>
                </Box>

                <Typography align="center" variant="body2" color="text.secondary" sx={{ mb: 2, fontWeight: 600 }}>
                  — OR UPLOAD FROM YOUR COMPUTER —
                </Typography>

                <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                  Select a folder or files containing the bulk PDF/Word reports. You can also drag and drop them here.
                </Typography>
                
                <Box
                  {...getBulkRootProps()}
                  sx={{
                    border: '2px dashed',
                    borderColor: isBulkDragActive ? 'primary.main' : 'rgba(255,255,255,0.2)',
                    borderRadius: 2,
                    p: 4,
                    textAlign: 'center',
                    bgcolor: isBulkDragActive ? 'rgba(0, 212, 255, 0.05)' : 'transparent',
                    cursor: 'pointer',
                    transition: 'all 0.2s ease',
                    '&:hover': {
                      borderColor: 'primary.main',
                      bgcolor: 'rgba(0, 212, 255, 0.02)'
                    }
                  }}
                >
                  <input {...getBulkInputProps()} />
                  <CloudUpload sx={{ fontSize: 48, color: isBulkDragActive ? 'primary.main' : 'text.secondary', mb: 2 }} />
                  <Typography variant="h6" gutterBottom>
                    {isBulkDragActive ? 'Drop files/folders here' : 'Drag & Drop files/folders here'}
                  </Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                    or use the buttons below
                  </Typography>
                  
                  <Box sx={{ display: 'flex', gap: 2, justifyContent: 'center', flexWrap: 'wrap' }} onClick={e => e.stopPropagation()}>
                    <Button variant="outlined" component="label" startIcon={folderLoading ? <CircularProgress size={18} color="inherit" /> : <Folder />} disabled={bulkRunning || folderLoading}>
                      {folderLoading ? 'Reading Files...' : 'Select Folder'}
                      <input type="file" webkitdirectory="true" directory="true" multiple hidden onChange={handleFolderSelect} disabled={bulkRunning || folderLoading} />
                    </Button>
                    <Button variant="outlined" component="label" startIcon={folderLoading ? <CircularProgress size={18} color="inherit" /> : <Description />} disabled={bulkRunning || folderLoading}>
                      {folderLoading ? 'Reading Files...' : 'Select Files'}
                      <input type="file" multiple hidden accept=".pdf,.doc,.docx" onChange={handleFolderSelect} disabled={bulkRunning || folderLoading} />
                    </Button>
                    <Button
                      variant="outlined"
                      component="label"
                      startIcon={folderLoading ? <CircularProgress size={18} color="inherit" /> : <FolderZip />}
                      disabled={bulkRunning || folderLoading}
                      sx={{ borderColor: 'rgba(0, 212, 255, 0.4)', color: '#00D4FF' }}
                    >
                      {folderLoading ? 'Reading Files...' : 'Select ZIP Archive'}
                      <input
                        type="file"
                        accept=".zip,application/zip,application/x-zip-compressed"
                        hidden
                        onChange={(e) => {
                          if (e.target.files && e.target.files[0]) {
                            setZipFile(e.target.files[0]);
                            setPdfFiles([]);
                            setBulkFilesData([]);
                            setExtractedPasswords([]);
                            setTxtFileNames([]);
                            e.target.value = null;
                            enqueueSnackbar(`ZIP archive "${e.target.files[0].name}" selected!`, { variant: 'info' });
                          }
                        }}
                        disabled={bulkRunning || folderLoading}
                      />
                    </Button>
                  </Box>
                </Box>

                {zipFile && (
                  <Paper
                    elevation={0}
                    sx={{
                      mt: 3,
                      p: 3,
                      borderRadius: 2,
                      background: 'rgba(0, 212, 255, 0.06)',
                      border: '1px solid rgba(0, 212, 255, 0.3)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: 2,
                    }}
                  >
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                      <FolderZip sx={{ fontSize: 44, color: '#00D4FF' }} />
                      <Box>
                        <Typography variant="subtitle1" fontWeight={700} sx={{ color: '#00D4FF' }}>
                          {zipFile.name}
                        </Typography>
                        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mt: 0.5, flexWrap: 'wrap' }}>
                          <Chip
                            size="small"
                            label={`${(zipFile.size / (1024 * 1024)).toFixed(2)} MB`}
                            variant="outlined"
                            sx={{ borderColor: 'rgba(0, 212, 255, 0.4)', color: '#00D4FF', fontWeight: 600 }}
                          />
                          <Chip
                            size="small"
                            label="Recursive Subdirectories"
                            color="info"
                            sx={{ fontWeight: 600 }}
                          />
                          <Chip
                            size="small"
                            label="Auto Password Harvesting (.txt & .docx)"
                            color="success"
                            sx={{ fontWeight: 600 }}
                          />
                        </Box>
                      </Box>
                    </Box>
                    <Button
                      variant="outlined"
                      color="error"
                      size="small"
                      onClick={() => setZipFile(null)}
                      disabled={bulkRunning}
                    >
                      Remove ZIP
                    </Button>
                  </Paper>
                )}

                {folderLoading && (
                  <Paper elevation={0} sx={{ mt: 2, p: 3, borderRadius: 2, background: 'rgba(0, 212, 255, 0.05)', border: '1px solid rgba(0, 212, 255, 0.15)', display: 'flex', alignItems: 'center', gap: 2 }}>
                    <CircularProgress size={28} sx={{ color: '#00D4FF' }} />
                    <Box>
                      <Typography variant="body1" fontWeight={600} sx={{ color: '#00D4FF' }}>
                        Loading your files, please wait...
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        Thank you for your patience. We are reading and preparing your files for upload. This may take a moment for large folders.
                      </Typography>
                    </Box>
                  </Paper>
                )}
                {!folderLoading && pdfFiles.length > 0 && (
                  <Typography variant="body2" color="success.main" sx={{ mt: 1 }}>
                    {pdfFiles.length} valid files found.
                  </Typography>
                )}
                {!folderLoading && txtFileNames.length > 0 && (
                  <Alert severity="info" sx={{ mt: 2, borderRadius: 2 }}>
                    Detected Text File(s): <strong>{txtFileNames.join(', ')}</strong> (Passwords loaded)
                  </Alert>
                )}
              </Box>

              <Box>
                <Typography variant="subtitle1" fontWeight={600} gutterBottom>
                  3. Batch Processing Mode
                </Typography>
                <FormControl component="fieldset" disabled={bulkRunning}>
                  <RadioGroup row value={batchMode} onChange={(e) => setBatchMode(e.target.value)}>
                    <FormControlLabel value="sequential" control={<Radio />} label="Sequential (1 by 1)" />
                    <FormControlLabel value="batch2" control={<Radio />} label="Batch of 2" />
                    <FormControlLabel value="batch4" control={<Radio />} label="Batch of 4" />
                    <FormControlLabel value="batch8" control={<Radio />} label="Batch of 8" />
                    <FormControlLabel value="batch16" control={<Radio />} label="Batch of 16" />
                    <FormControlLabel value="batch32" control={<Radio />} label="Batch of 32" />
                  </RadioGroup>
                </FormControl>
              </Box>

              <Box sx={{ display: 'flex', gap: 2, alignItems: 'center' }}>
                  <Button
                    variant="contained"
                    color="primary"
                    size="large"
                    startIcon={isStagingBatch ? <CircularProgress size={20} color="inherit" /> : <PlayArrow />}
                    onClick={handleBulkLaunch}
                    disabled={bulkRunning || isStagingBatch || (pdfFiles.length === 0 && !serverPath && !zipFile)}
                  >
                    {isStagingBatch
                      ? (zipFile ? 'Staging ZIP Archive...' : 'Staging Batch on Server...')
                      : zipFile
                      ? 'Launch ZIP Processing'
                      : bulkRunning && !bulkPaused
                      ? 'Running...'
                      : 'Launch Bulk Processing'}
                  </Button>
                  
                  {bulkRunning && !bulkFinished && !bulkPaused && (
                    <Button variant="contained" color="warning" size="large" onClick={pauseBulkUpload}>
                      Pause Queue
                    </Button>
                  )}
                  {bulkPaused && !bulkFinished && (
                    <Button variant="contained" color="success" size="large" onClick={resumeBulkUpload}>
                      Resume Queue
                    </Button>
                  )}
                  {(bulkRunning || bulkPaused) && !bulkFinished && (
                    <Button variant="contained" color="error" size="large" onClick={() => { pauseBulkUpload(); setBulkFinished(true); setBulkRunning(false); }}>
                      Stop
                    </Button>
                  )}
                  
                  {etaSeconds !== null && (
                    <Typography variant="body2" sx={{ ml: 2, color: 'text.secondary' }}>
                      ETA: {Math.floor(etaSeconds / 60)}m {etaSeconds % 60}s
                    </Typography>
                  )}
                </Box>

                {uploadTransferProgress !== null && (
                  <Box sx={{ mt: 2, p: 2, borderRadius: 2, background: 'rgba(0, 212, 255, 0.08)', border: '1px solid rgba(0, 212, 255, 0.25)' }}>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 1 }}>
                      <Typography variant="body2" color="#00D4FF" fontWeight={600}>
                        Uploading files to server staging ({uploadTransferProgress}%)...
                      </Typography>
                      <Typography variant="body2" color="#00D4FF" fontWeight={600}>
                        {uploadTransferProgress}%
                      </Typography>
                    </Box>
                    <LinearProgress
                      variant="determinate"
                      value={uploadTransferProgress}
                      sx={{
                        height: 8,
                        borderRadius: 4,
                        backgroundColor: 'rgba(0, 212, 255, 0.1)',
                        '& .MuiLinearProgress-bar': { background: 'linear-gradient(90deg, #00D4FF, #00E676)' }
                      }}
                    />
                  </Box>
                )}

              {/* Progress and Detailed Tracking Table */}
              {(bulkRunning || bulkFinished || bulkFilesData.length > 0) && (
                <Box sx={{ mt: 2 }}>
                  <Typography variant="body2" sx={{ mb: 1 }}>
                    Processed {bulkProgress} of {bulkTotal} files
                  </Typography>
                  <LinearProgress variant="determinate" value={bulkTotal > 0 ? (bulkProgress / bulkTotal) * 100 : 0} sx={{ height: 10, borderRadius: 5, mb: 3, backgroundColor: 'rgba(0, 212, 255, 0.1)', '& .MuiLinearProgress-bar': { background: 'linear-gradient(90deg, #00D4FF, #00E676)' } }} />
                  
                  <TableContainer component={Paper} elevation={0} sx={{ border: '1px solid rgba(255,255,255,0.1)', background: 'rgba(0,0,0,0.1)' }}>
                    <Table size="small">
                      <TableHead sx={{ background: 'rgba(255,255,255,0.05)' }}>
                        <TableRow>
                          <TableCell sx={{ fontWeight: 600 }}>File Name</TableCell>
                          <TableCell sx={{ fontWeight: 600 }}>Protected</TableCell>
                          <TableCell sx={{ fontWeight: 600 }}>Status</TableCell>
                          <TableCell sx={{ fontWeight: 600 }}>Details</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {bulkFilesData.map((row) => (
                          <TableRow key={row.id} sx={{ '&:last-child td, &:last-child th': { border: 0 } }}>
                            <TableCell component="th" scope="row">
                              {row.name}
                            </TableCell>
                            <TableCell sx={{ color: row.protected === 'Decrypted' ? 'success.main' : 'inherit', fontWeight: row.protected === 'Decrypted' ? 600 : 400 }}>
                              {row.protected || 'No'}
                            </TableCell>
                            <TableCell>{renderStatusChip(row.status)}</TableCell>
                            <TableCell sx={{ color: row.status === 'Failed' ? 'error.main' : 'text.secondary' }}>
                              {row.details}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                  
                  {renderFinalReport()}

                </Box>
              )}

            </Box>
          </CardContent>
        </Card>
      )}

      {/* --- BATCH HISTORY & MONITOR TAB --- */}
      {tabValue === 2 && (
        <Box className="fade-in-up">
          <BatchHistoryPanel />
        </Box>
      )}

      {/* Batch Staging Modal Dialog */}
      <Dialog
        open={isStagingBatch}
        disableEscapeKeyDown
        PaperProps={{
          sx: {
            background: isLight ? '#FFFFFF' : 'rgba(10, 14, 23, 0.96)',
            border: isLight ? '1px solid rgba(15, 23, 42, 0.1)' : '1px solid rgba(0, 212, 255, 0.4)',
            borderRadius: 3,
            p: 3,
            minWidth: 420,
            maxWidth: 520,
            textAlign: 'center',
            boxShadow: isLight ? '0 16px 48px rgba(0, 0, 0, 0.15)' : '0 16px 48px rgba(0, 0, 0, 0.8), 0 0 32px rgba(0, 212, 255, 0.25)',
            backdropFilter: 'blur(16px)',
          },
        }}
      >
        <DialogContent sx={{ p: 2, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <Box sx={{ position: 'relative', display: 'inline-flex', mb: 3 }}>
            <CircularProgress
              variant={uploadTransferProgress !== null ? 'determinate' : 'indeterminate'}
              value={uploadTransferProgress !== null ? uploadTransferProgress : undefined}
              size={76}
              thickness={4}
              sx={{
                color: isLight ? '#0284C7' : '#00D4FF',
                filter: isLight ? 'none' : 'drop-shadow(0 0 10px rgba(0, 212, 255, 0.7))',
              }}
            />
            {uploadTransferProgress !== null && (
              <Box
                sx={{
                  top: 0,
                  left: 0,
                  bottom: 0,
                  right: 0,
                  position: 'absolute',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Typography variant="body2" component="div" fontWeight={700} sx={{ color: isLight ? '#0284C7' : '#00D4FF', fontSize: '1rem' }}>
                  {`${uploadTransferProgress}%`}
                </Typography>
              </Box>
            )}
          </Box>

          <Typography variant="h6" fontWeight={700} color={isLight ? '#0F172A' : '#FFFFFF'} sx={{ mb: 1 }}>
            Staging Batch on Server
          </Typography>

          <Typography variant="body2" color="text.secondary" sx={{ mb: 3, maxWidth: 440, lineHeight: 1.6 }}>
            Please wait while your files are securely uploaded and prepared on the server. For large batches or folders, this may take a moment.
          </Typography>

          <Box sx={{ width: '100%', mb: 2.5 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 1 }}>
              <Typography variant="caption" sx={{ color: '#00D4FF', fontWeight: 600 }}>
                {stagingDetails || 'Uploading files...'}
              </Typography>
              {uploadTransferStats && (
                <Typography variant="caption" color="text.secondary">
                  {uploadTransferStats.loadedMB} MB / {uploadTransferStats.totalMB} MB
                </Typography>
              )}
            </Box>
            <LinearProgress
              variant={uploadTransferProgress !== null ? 'determinate' : 'indeterminate'}
              value={uploadTransferProgress !== null ? uploadTransferProgress : undefined}
              sx={{
                height: 8,
                borderRadius: 4,
                backgroundColor: 'rgba(255, 255, 255, 0.08)',
                '& .MuiLinearProgress-bar': {
                  background: 'linear-gradient(90deg, #00D4FF, #00E676)',
                },
              }}
            />
          </Box>

          <Paper
            elevation={0}
            sx={{
              width: '100%',
              p: 1.8,
              borderRadius: 2,
              background: isLight ? 'rgba(16, 185, 129, 0.08)' : 'rgba(0, 230, 118, 0.06)',
              border: isLight ? '1px solid rgba(16, 185, 129, 0.25)' : '1px solid rgba(0, 230, 118, 0.2)',
              display: 'flex',
              alignItems: 'center',
              gap: 1.5,
            }}
          >
            <CheckCircle sx={{ color: isLight ? '#059669' : '#00E676', fontSize: 22, flexShrink: 0 }} />
            <Typography variant="caption" sx={{ color: isLight ? '#334155' : '#E2E8F0', textAlign: 'left', lineHeight: 1.4 }}>
              Once staged, processing continues entirely in the background. You can safely close or leave this page anytime.
            </Typography>
          </Paper>
        </DialogContent>
      </Dialog>
    </Box>
  );
}

export default UploadReportPage;
