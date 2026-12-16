/** @jsx jsx */
import { jsx } from 'jimu-core';
import { AllWidgetSettingProps } from 'jimu-for-builder';
import {
  SettingSection,
  SettingRow
} from 'jimu-ui/advanced/setting-components';
import { Input } from 'jimu-ui';
import { IMConfig } from '../config';
import AccessSetting, { defaultAccessConfig } from './AccessSetting';

const Setting = (props: AllWidgetSettingProps<IMConfig>) => {
  const { config, id, onSettingChange } = props;

  const handleConfigChange = (key: string, value: any) => {
    onSettingChange({ id, config: config.set(key, value) });
  };

  const rawAccessConfig = (config as any)?.accessConfig;
  const accessConfig = rawAccessConfig
    ? (typeof rawAccessConfig.asMutable === 'function'
        ? rawAccessConfig.asMutable({ deep: true })
        : rawAccessConfig)
    : defaultAccessConfig;

  return (
    <div className="widget-setting-atmosphere-monitoring" style={{ padding: '20px' }}>
      <SettingSection title="API Settings">
        <SettingRow label="API Base URL">
          <Input
            type="text"
            placeholder="Enter API base URL for chart data"
            value={config.apiBaseUrl || ''}
            onChange={(e) => handleConfigChange('apiBaseUrl', e.target.value)}
          />
        </SettingRow>
        <SettingRow label="Image Server URL">
          <Input
            type="text"
            placeholder="Enter ArcGIS Image Server URL (optional)"
            value={config.imageServerUrl || ''}
            onChange={(e) => handleConfigChange('imageServerUrl', e.target.value)}
          />
        </SettingRow>
      </SettingSection>

      <SettingSection title="Доступ по группам">
        <SettingRow>
          <div style={{ fontSize: '12px', color: '#888', marginBottom: '12px', lineHeight: '1.6' }}>
            <b style={{ color: '#c084fc' }}>Полный доступ:</b> группы видят все регионы без ограничений.<br />
            <b style={{ color: '#c084fc' }}>Правила (Rules):</b> для блокировки региона добавь поле{' '}
            <code style={{ background: '#2a2a2a', padding: '1px 4px', borderRadius: '3px' }}>region_soato</code>,
            оператор <code style={{ background: '#2a2a2a', padding: '1px 4px', borderRadius: '3px' }}>equal</code>,
            значение — код SOATO (например{' '}
            <code style={{ background: '#2a2a2a', padding: '1px 4px', borderRadius: '3px' }}>1726</code>{' '}
            = Ташкент город,{' '}
            <code style={{ background: '#2a2a2a', padding: '1px 4px', borderRadius: '3px' }}>1727</code>{' '}
            = Ташкентская область).<br />
            Пользователи без совпадающей группы получают экран «Нет доступа».
          </div>
        </SettingRow>
        <AccessSetting
          value={accessConfig}
          onChange={(newConfig) => handleConfigChange('accessConfig', newConfig)}
          title="Настройки доступа"
          buttonLabel="Настроить доступ"
        />
      </SettingSection>
    </div>
  );
};

export default Setting;
