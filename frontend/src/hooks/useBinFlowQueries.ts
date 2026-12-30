import { QueryClient, useQuery } from "@tanstack/react-query";
import { getBinPredictions, getBins } from "../services/binService";
import { getAppConfig } from "../services/configService";
import { getFleetPlan, getTrucks } from "../services/fleetService";
import { getOpsState } from "../services/operationsService";
import { getSimulationStatus } from "../services/simulationService";
import {
    getBinFlow2Report,
    getMlStatus,
    getOptimization,
    getSimulation30Forecast,
} from "../services/optimizationService";

export const queryClient = new QueryClient({
    defaultOptions: {
        queries: {
            staleTime: 30_000, // serve cached data instantaneously for 30s
            gcTime: 10 * 60_000, // keep unused page data in memory for 10 min
            refetchOnWindowFocus: false,
            retry: 1,
        },
    },
});

export function useAppConfigQuery() {
    return useQuery({
        queryKey: ["appConfig"],
        queryFn: getAppConfig,
        staleTime: 5 * 60_000,
    });
}

export function useBinsQuery(refetchInterval?: number | false) {
    return useQuery({
        queryKey: ["bins"],
        queryFn: getBins,
        staleTime: 10_000,
        refetchInterval: refetchInterval ?? false,
    });
}

export function useBinPredictionsQuery() {
    return useQuery({
        queryKey: ["binPredictions"],
        queryFn: getBinPredictions,
        staleTime: 60_000,
    });
}

export function useTrucksQuery(refetchInterval?: number | false) {
    return useQuery({
        queryKey: ["trucks"],
        queryFn: getTrucks,
        staleTime: 15_000,
        refetchInterval: refetchInterval ?? false,
    });
}

export function useFleetPlanQuery(refetchInterval?: number | false) {
    return useQuery({
        queryKey: ["fleetPlan"],
        queryFn: getFleetPlan,
        staleTime: 15_000,
        refetchInterval: refetchInterval ?? false,
    });
}

export function useOpsStateQuery(refetchInterval?: number | false) {
    return useQuery({
        queryKey: ["opsState"],
        queryFn: getOpsState,
        staleTime: 10_000,
        refetchInterval: refetchInterval ?? false,
    });
}

export function useSimulationStatusQuery(refetchInterval: number | false = 10_000) {
    return useQuery({
        queryKey: ["simulationStatus"],
        queryFn: getSimulationStatus,
        staleTime: 5_000,
        refetchInterval,
    });
}

export function useOptimizationQuery() {
    return useQuery({
        queryKey: ["optimization"],
        queryFn: getOptimization,
        staleTime: 45_000,
    });
}

export function useSixWayQuery(params?: { threshold?: number; fuelPrice?: number; truckCost?: number }) {
    return useQuery({
        queryKey: ["sixWay", params?.threshold ?? "def", params?.fuelPrice ?? "def", params?.truckCost ?? "def"],
        queryFn: () => getSimulation30Forecast(params),
        staleTime: 5 * 60_000,
    });
}

export function useMlStatusQuery() {
    return useQuery({
        queryKey: ["mlStatus"],
        queryFn: getMlStatus,
        staleTime: 60_000,
    });
}

export function useBinFlow2ReportQuery() {
    return useQuery({
        queryKey: ["binFlow2Report"],
        queryFn: getBinFlow2Report,
        staleTime: 10 * 60_000,
    });
}

export function prefetchCoreData() {
    void queryClient.prefetchQuery({ queryKey: ["appConfig"], queryFn: getAppConfig, staleTime: 5 * 60_000 });
    void queryClient.prefetchQuery({ queryKey: ["trucks"], queryFn: getTrucks, staleTime: 15_000 });
    void queryClient.prefetchQuery({ queryKey: ["opsState"], queryFn: getOpsState, staleTime: 15_000 });
    void queryClient.prefetchQuery({ queryKey: ["binFlow2Report"], queryFn: getBinFlow2Report, staleTime: 10 * 60_000 });
}
