// useGetSportItems.ts
import {useQuery} from 'react-query';
import {getApp} from '@react-native-firebase/app';
import {getAuth} from '@react-native-firebase/auth';
import {loadSportItemsByDate} from 'app/utils/sportItems.utils';

const useGetSportItems = () => {
  const owner = getAuth(getApp()).currentUser?.uid;
  const {
    data: sportItems,
    isLoading,
    isError,
  } = useQuery(['sportItems', owner], loadSportItemsByDate, {
    // Only fetch sport items when a user is authenticated
    enabled: Boolean(owner),
  });

  return {sportItems, isLoading, isError};
};

export default useGetSportItems;
