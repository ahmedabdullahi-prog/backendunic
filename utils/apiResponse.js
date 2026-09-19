export const sendSuccess = (res, data = {}, statusCode = 200) => {
  res.status(statusCode).json({ success: true, ...data });
};

export const sendPaginated = (res, { data, pagination, extra = {} }) => {
  res.status(200).json({
    success: true,
    data,
    pagination,
    ...extra,
  });
};
