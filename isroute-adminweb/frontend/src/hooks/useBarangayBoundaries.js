import { useEffect, useState } from 'react';
import { apiService } from '../services/apiService';

export function useBarangayBoundaries(enabled = true) {
  const [features, setFeatures] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(enabled);

  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    setLoading(true);
    apiService.getBarangayBoundaries().then(data => {
      if (active) {
        setFeatures(data.features);
        setError('');
      }
    }).catch(error => {
      if (active) setError(error.message || 'Barangay boundaries could not be loaded.');
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [enabled]);

  return { features, error, loading: enabled && loading };
}
