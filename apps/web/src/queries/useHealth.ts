import { useQuery } from '@tanstack/react-query';
import { healthService } from '../services/healthService';
import { healthKeys } from './keys';

export function useHealth() {
    return useQuery({
        queryKey: healthKeys.detail,
        queryFn: ({ signal }) => healthService.getHealth(signal),
        staleTime: 1000 * 60,
    });
}

