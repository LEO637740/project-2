// 宿主开发人员填写已配置业务域名的现场页面地址，例如 https://farm.example.cn/#field。
const FIELD_URL = '';

// 现场页面使用固定的 HTTPS 地址。有效路径可以是站点首页或部署在子目录中的页面。
const fieldAddress = /^(https:\/\/[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+\/[a-zA-Z0-9._~/-]*#field)(?:\?embed=1)?$/;
const fieldPage = fieldAddress.exec(FIELD_URL);

Page({
  data: {
    src: fieldPage ? fieldPage[1] + '?embed=1' : '',
    message: '种植监测地址尚未配置，请联系小程序管理员。',
  },

  onFieldError() {
    this.setData({
      src: '',
      message: '现场监测页面加载失败，请检查网络，或请管理员核对站点地址和业务域名。',
    });
  },
});
