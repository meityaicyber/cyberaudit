import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { Paper, TextField, Button, Alert, InputAdornment, IconButton } from '@mui/material';
import { Visibility, VisibilityOff } from '@mui/icons-material';
import { useAuth } from '../contexts/AuthContext';
import { Masthead } from '../components/Layout';
import Footer from '../components/Footer';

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
        <Paper component="form" variant="outlined" onSubmit={handleSubmit(onSubmit)}
          noValidate aria-labelledby="sign-in-title" aria-busy={loading}>
          <h1 id="sign-in-title">Sign in</h1>
          <p>Use the account issued by your administrator.</p>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField fullWidth required id="username" label="Username" autoComplete="username"
            {...register('username')} error={!!errors.username} helperText={errors.username?.message} />
          <TextField fullWidth required id="password" label="Password" autoComplete="current-password"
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
          <Button variant="contained" type="submit" size="large" disabled={loading}>
            {loading ? 'Signing in…' : 'Sign in'}
          </Button>
        </Paper>
        <aside>
          <h2>Access and support</h2>
          <p>Access to audit reports and administrative tools depends on your assigned role.</p>
          <p>For a password reset or a change of access, contact your department’s portal administrator.</p>
          <p>On a shared computer, decline any prompt to save your password.</p>
        </aside>
      </main>
      <Footer />
    </div>
  );
}

export default LoginPage;
