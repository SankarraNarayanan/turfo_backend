const removeIndexesFromObject = (item) => {
    const {
        pk, sk, gsipk, gsisk, gsipk1, gsisk1, gsipk2, gsisk2, ...rest
    } = item;
    return rest;
};

const removeIndexesFromArray = (arr) => {
    let result = [];
    arr.forEach((item) => {
        const {
            pk, sk, gsipk, gsisk, gsipk1, gsisk1, ...rest
        } = item;
        result.push(rest);
    });
    return result;
};

module.exports = {
    removeIndexesFromObject,
    removeIndexesFromArray
};
