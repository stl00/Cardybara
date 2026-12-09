import React from 'react';
import {EllipsisOutlined} from '@ant-design/icons';
import {t} from './i18n';

// #1053: the overflow button of an antd Tabs bar is an icon only; give it a name in the app's language.
export const tabsMore = () => ({icon: <><EllipsisOutlined/><span className="visually-hidden">{t('更多')}</span></>});
