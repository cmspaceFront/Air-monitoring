export interface MapInfo {
  region: string;
  date: string;
  value: string;
  temperature?: number;
  windSpeed?: number;
  temperatureSource?: 'ERA' | 'GFS';
  windSource?: 'old' | 'GFS';
  gasValue?: number;
  gasParameter?: string;
}

export interface ChartDataPoint {
  month: string;
  value: number;
  date?: string;
  period?: string;
  unit?: string;
}

export interface LegendItem {
  value: number;
  color: string;
}

export interface WidgetFilters {
  parameter: string;
  region: string;
  period: string;
}

export interface MapViewRef {
  current: __esri.MapView | null;
}

