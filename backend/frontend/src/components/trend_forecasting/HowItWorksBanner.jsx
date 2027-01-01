import React from 'react';
import { HelpOutline, ExpandMore } from '@mui/icons-material';

export default function HowItWorksBanner() {
  return (
    <details className="forecast-help">
      <summary>
        <HelpOutline fontSize="small" />
        How to read a forecast
        <ExpandMore className="help-chevron" />
      </summary>
      <ol>
        <li><strong>Check the source data.</strong> Confirm the date range, reporting frequency and number of periods with audit findings. Missing periods can affect the estimate.</li>
        <li><strong>Review the settings.</strong> The forecast horizon is the number of future periods. Compare models over the same period and check the error reported for historical data.</li>
        <li><strong>Interpret the range.</strong> Forecast bands show uncertainty. A wider band means less precision. Review the underlying reports before assigning follow-up work.</li>
      </ol>
    </details>
  );
}
