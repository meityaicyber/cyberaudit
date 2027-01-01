import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { Paper, TextField, Button, Alert, InputAdornment, IconButton } from '@mui/material';
import { ArrowForward, HelpOutline, LockOutlined, Visibility, VisibilityOff } from '@mui/icons-material';
import { useAuth } from '../contexts/AuthContext';
import { Masthead } from '../components/Layout';
import Footer from '../components/Footer';

// Architectural linework stays local so the sign-in page works offline.
function Skyline() {
  return (
    <svg className="skyline" viewBox="0 0 440 150" fill="none" stroke="currentColor"
      strokeWidth="1.2" strokeLinejoin="round" aria-hidden="true">
      <path d="M0 137H440M0 142H440M0 148H440M0 92H145M295 92H440M0 99H145M295 99H440" />
      {[0, 304].map(x => (
        <g key={x} transform={'translate(' + x + ' 0)'}>
          <path d="M0 92V79H28V64H84V79H136V92M25 64H87L56 49ZM34 59V49Q56 17 78 49V59M31 49H81M56 35V24M0 84H136" />
          {Array.from({length: 9}, (_, i) => (
            <path key={i} transform={'translate(' + 15*i + ' 0)'} d="M2 137V106Q7 96 12 106V137M2 132H12M2 112H12" />
          ))}
          {[33,45,57,69].map(n => <rect key={n} x={n} y="68" width="7" height="11" />)}
        </g>
      ))}
      <path d="M126 137V129H136V84H146V72H168V60H178V52H262V60H272V72H294V84H304V129H314V137M133 129H307M136 89H304M141 84H299M146 77H294M168 65H272M178 60H262M190 52V44H250V52M195 44V38H245V44M198 38C198 7 242 7 242 38M194 38H246M207 38Q220 -5 233 38M220 15V1L236 5L220 9" />
      {Array.from({length: 11}, (_, i) => (
        <path key={i} transform={'translate(' + (142 + 14.7*i) + ' 0)'} d="M0 129V125H2V95H0V91H9V95H7V125H9V129M0 95H9M0 125H9" />
      ))}
      <path d="M175 84L220 63L265 84ZM190 81L220 68L250 81ZM159 137L170 129M281 137L270 129M150 133H290" />
    </svg>
  );
}

const loginSchema = z.object({
  username: z.string().min(1, 'Enter your username'),
  password: z.string().min(1, 'Enter your password'),
});

function LoginPage() {
  useEffect(() => { document.title = 'Sign in | Cyber Audit Report Management'; }, []);


  const { login, user } = useAuth();
  const navigate = useNavigate();
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      username: '',
      password: '',
    },
  });

  // Redirect if already logged in
  useEffect(() => {
    if (user) navigate('/dashboard', { replace: true });
  }, [user, navigate]);

  const onSubmit = async (data) => {
    setError('');
    setLoading(true);
    try {
      await login(data.username, data.password);
      navigate('/dashboard', { replace: true });
    } catch (err) {
      const message = err.response?.data?.detail;
      setError(typeof message === 'string' ? message : 'Sign-in failed. Check your username and password or contact your administrator.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-page">
      <Masthead />
      <main id="content" tabIndex={-1} className="login-main">
        <div className="entry-panel">
        <Paper component="form" variant="outlined" onSubmit={handleSubmit(onSubmit)}
          noValidate aria-labelledby="sign-in-title" aria-busy={loading}>
          <div>
            <h1 id="sign-in-title">Sign in</h1>
            <p>Use your assigned portal credentials.</p>
          </div>
          {error && <Alert severity="error">{error}</Alert>}
          <div className="entry-field">
            <label htmlFor="username">Username</label>
            <TextField fullWidth required id="username" autoComplete="username"
            {...register('username')} error={!!errors.username} helperText={errors.username?.message} />
          </div>
          <div className="entry-field">
            <label htmlFor="password">Password</label>
            <TextField fullWidth required id="password" autoComplete="current-password"
            type={showPassword ? 'text' : 'password'} {...register('password')}
            error={!!errors.password} helperText={errors.password?.message}
            InputProps={{ endAdornment: (
              <InputAdornment position="end">
                <IconButton type="button" aria-label={showPassword ? 'Hide password' : 'Show password'}
                  onClick={() => setShowPassword(!showPassword)}>
                  {showPassword ? <VisibilityOff /> : <Visibility />}
                </IconButton>
              </InputAdornment>
            ) }} />
          </div>
          <Button endIcon={<ArrowForward />} variant="contained" type="submit" size="large" disabled={loading}>
            {loading ? 'Signing in…' : 'Sign in'}
          </Button>
          <div className="entry-help">
            <HelpOutline fontSize="small" />
            <div><strong>Need help signing in?</strong>
              <p>Contact your department’s portal administrator for a password reset or access request.</p>
            </div>
          </div>
        </Paper>
        <aside aria-label="Portal information">
          <div className="entry-kicker"><LockOutlined fontSize="small" /> Restricted access</div>
          <h2>Cyber Audit<br />Report Management</h2>
          <p>Submit audit reports, review findings and track validation status in one place.</p>
          <Skyline />
        </aside>
        </div>
      </main>
      <Footer />
    </div>
  );
}

export default LoginPage;
